import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { lookup } from 'dns/promises';
import type { LookupAddress, LookupOptions } from 'dns';
import { isIP } from 'net';
import { BucketItem, Client } from 'minio';
import { Agent, fetch } from 'undici';
import ipaddr from 'ipaddr.js';

type UndiciResponse = Awaited<ReturnType<typeof fetch>>;

/** Mirrors the multipart upload limit in MediaController (10MB). */
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

/**
 * How long a single remote-image fetch may run before it is aborted —
 * covers the whole operation, from the request going out through the
 * response body being fully read, not just the wait for headers. Without
 * that, a server that answers quickly and then drips the body forever could
 * hold the request handler and its pinned connection open indefinitely.
 */
const REMOTE_FETCH_TIMEOUT_MS = 10_000;

/** Redirect hops allowed while fetching a remote image (see uploadFromUrl). */
const MAX_REMOTE_REDIRECTS = 5;

/**
 * Additional non-public ranges that the installed `ipaddr.js` (1.9.1)
 * doesn't classify under any special-purpose range at all — `range()`
 * reports plain addresses in these blocks as ordinary `unicast`, the same
 * as a real public address, so the allowlist check below can't catch them
 * on its own. Checked explicitly in addition to `range()`.
 *
 * - 198.18.0.0/15 — IANA "Benchmarking" (RFC 2544): reserved for network
 *   equipment throughput testing, never routed on the public internet.
 */
const EXTRA_DISALLOWED_IPV4_CIDRS: [ipaddr.IPv4, number][] = [
  [ipaddr.IPv4.parse('198.18.0.0'), 15],
];

/**
 * True when `address` (an IPv4/IPv6 literal, as returned by DNS resolution)
 * is anything other than an ordinary publicly-routable address. Used to stop
 * the "add image from URL" feature from being used as an SSRF pivot against
 * the server's own host or internal network.
 *
 * This is deliberately an allowlist, not a blocklist: `ipaddr.js` classifies
 * every address into a named range (`loopback`, `private`, `linkLocal`,
 * `uniqueLocal`, `carrierGradeNat`, `multicast`, `reserved`, ...) and falls
 * back to `unicast` only for addresses that don't match any special-purpose
 * range — i.e. ordinary global unicast space. A blocklist has to be kept in
 * sync with every range `ipaddr.js` knows about, and it is easy to miss one
 * — this project's previous blocklist omitted `reserved` entirely, which
 * covers documentation space like 192.0.2.0/24 and 203.0.113.0/24: none of
 * those are internal to this host, but none are meant to be publicly
 * reachable either. Requiring `range() === 'unicast'` rejects those,
 * `multicast`, `broadcast`, and any future special-purpose range the same
 * way, without needing to name it here — plus the ranges in
 * `EXTRA_DISALLOWED_IPV4_CIDRS` that `ipaddr.js` itself doesn't know about.
 *
 * IPv6 has multiple ways to spell an IPv4 address as an IPv6 literal — e.g.
 * `::ffff:127.0.0.1` (dotted) and `::ffff:7f00:1` (hex groups) both mean
 * 127.0.0.1. A naive check that only unwraps the dotted form lets the hex
 * form slip through as an "IPv6 address" that matches none of the IPv6
 * range rules either. `ipaddr.process()` parses either IPv6 notation and,
 * for an IPv4-mapped address, hands back the plain IPv4 address it encodes,
 * so classification below always runs against the real address instead of
 * whichever spelling the caller used.
 */
function isDisallowedAddress(address: string): boolean {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.process(address);
  } catch {
    // Not a parseable IP literal — treat as disallowed rather than letting
    // something we can't classify through.
    return true;
  }

  if (parsed.range() !== 'unicast') return true;

  if (parsed.kind() === 'ipv4') {
    const ipv4 = parsed as ipaddr.IPv4;
    if (EXTRA_DISALLOWED_IPV4_CIDRS.some((cidr) => ipv4.match(cidr))) {
      return true;
    }
  }

  return false;
}

/**
 * Sniff the leading magic bytes of an upload and return the canonical MIME
 * type + extension for the image formats the media library accepts. Returns
 * null for anything else. The client-supplied mimetype is deliberately
 * ignored — see upload().
 */
function detectImageType(
  buffer: Buffer,
): { mimeType: string; extension: string } | null {
  if (!buffer || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { mimeType: 'image/png', extension: '.png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', extension: '.jpg' };
  }

  // GIF: "GIF87a" / "GIF89a"
  if (buffer.toString('ascii', 0, 4) === 'GIF8') {
    return { mimeType: 'image/gif', extension: '.gif' };
  }

  // WebP: "RIFF" .... "WEBP"
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mimeType: 'image/webp', extension: '.webp' };
  }

  return null;
}

/**
 * True when a MinIO client error means "this object no longer exists" —
 * a HEAD on a missing key answers 404 (`NotFound`), and S3-compatible
 * backends may instead send `NoSuchKey`.
 */
function isObjectGoneError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === 'NotFound' || code === 'NoSuchKey';
}

export interface UploadedMedia {
  /** Object key inside the bucket — needed to delete the file later. */
  key: string;
  /** Publicly reachable URL the frontend can render directly. */
  url: string;
  name: string;
  mimeType: string;
  size: number;
}

/** A media object as returned when listing the whole bucket. */
export interface StoredMedia extends UploadedMedia {
  /** ISO timestamp of when the object was last written. */
  lastModified: string;
}

/**
 * Thin wrapper around the MinIO client used by the CMS media library.
 * Ensures the bucket exists (and is publicly readable) on startup, then
 * exposes simple upload/remove helpers for the MediaController.
 */
@Injectable()
export class MinioService implements OnModuleInit {
  private readonly logger = new Logger(MinioService.name);
  private readonly client: Client;
  private readonly bucket: string;
  private readonly publicUrl: string;
  /**
   * How long a single bucket-initialization attempt may run before it is
   * abandoned. Bounds startup and keeps a stalled MinIO connection from
   * wedging every later media call behind a promise that never settles.
   */
  private readonly initTimeoutMs: number;

  /** Flips to true once the bucket exists and its policy is installed. */
  private bucketReady = false;
  /** In-flight initialization attempt, so concurrent callers share one. */
  private bucketInit?: Promise<void>;

  constructor(private readonly config: ConfigService) {
    const endPoint = this.config.get<string>('MINIO_ENDPOINT', 'localhost');
    const port = this.config.get<number>('MINIO_PORT', 9000);
    const useSSL = this.config.get<string>('MINIO_USE_SSL', 'false') === 'true';

    this.bucket = this.config.get<string>('MINIO_BUCKET', 'smartbin-media');
    this.initTimeoutMs = this.config.get<number>(
      'MINIO_INIT_TIMEOUT_MS',
      10_000,
    );
    this.client = new Client({
      endPoint,
      port,
      useSSL,
      accessKey: this.config.get<string>('MINIO_ACCESS_KEY', 'minioadmin'),
      secretKey: this.config.get<string>('MINIO_SECRET_KEY', 'minioadmin123'),
    });

    this.publicUrl =
      this.config.get<string>('MINIO_PUBLIC_URL', '') ||
      `${useSSL ? 'https' : 'http'}://${endPoint}:${port}/${this.bucket}`;
  }

  async onModuleInit() {
    // Best-effort: if MinIO is not up yet — or accepts the connection but
    // never answers — the app still boots within initTimeoutMs, and the
    // first media operation after it recovers runs initialization itself.
    try {
      await this.ensureBucket();
    } catch (error) {
      this.logger.error(
        `Could not reach MinIO at startup — media operations will retry once it's available: ${(error as Error).message}`,
      );
    }
  }

  /**
   * Idempotently ensure the bucket exists and is publicly readable. A no-op
   * once it has succeeded; until then every call retries, so the backend
   * recovers on its own after a MinIO outage without needing a restart.
   */
  private async ensureBucket(): Promise<void> {
    if (this.bucketReady) return;
    if (!this.bucketInit) {
      this.bucketInit = this.withInitTimeout(this.initBucket()).finally(() => {
        // Always release the slot — even on timeout — so a stalled attempt
        // cannot permanently occupy it and a later call can retry.
        this.bucketInit = undefined;
      });
    }
    await this.bucketInit;
  }

  /**
   * Reject after `initTimeoutMs` if `work` has not settled. The abandoned
   * `work` promise keeps running in the background; if it eventually
   * succeeds it still flips `bucketReady`, so the retry becomes a no-op.
   */
  private withInitTimeout(work: Promise<void>): Promise<void> {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<void>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(`MinIO did not respond within ${this.initTimeoutMs}ms`),
          ),
        this.initTimeoutMs,
      );
      // Don't let the timer hold the event loop open on its own.
      timer.unref?.();
    });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
  }

  private async initBucket(): Promise<void> {
    const exists = await this.client.bucketExists(this.bucket);
    if (!exists) {
      await this.client.makeBucket(this.bucket);
      this.logger.log(`Created MinIO bucket "${this.bucket}"`);
    }

    // The media library links straight to these URLs from the public
    // website, so every object in the bucket must be anonymously readable.
    await this.client.setBucketPolicy(
      this.bucket,
      JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Effect: 'Allow',
            Principal: { AWS: ['*'] },
            Action: ['s3:GetObject'],
            Resource: [`arn:aws:s3:::${this.bucket}/*`],
          },
        ],
      }),
    );

    this.bucketReady = true;
  }

  async upload(file: Express.Multer.File): Promise<UploadedMedia> {
    return this.storeBuffer(file.buffer, file.originalname);
  }

  /**
   * Fetch a remote image server-side and store it in MinIO, so "add from
   * URL" ends up backed by the same bucket as a direct upload instead of
   * just linking to (and trusting the uptime of) a third-party URL.
   */
  async uploadFromUrl(rawUrl: string, name?: string): Promise<UploadedMedia> {
    const { response, finalUrl, dispatcher, signal, cancelTimeout } =
      await this.fetchRemoteImage(rawUrl);

    try {
      if (!response.ok) {
        throw new BadRequestException(
          `That URL returned HTTP ${response.status}`,
        );
      }

      const contentLength = Number(response.headers.get('content-length'));
      if (contentLength > MAX_FILE_SIZE_BYTES) {
        throw new PayloadTooLargeException(
          `Remote image exceeds the ${MAX_FILE_SIZE_BYTES} byte limit`,
        );
      }

      const buffer = await this.readBodyWithLimit(
        response,
        MAX_FILE_SIZE_BYTES,
        signal,
      );

      const pathName = this.safeDecodeURIComponent(
        new URL(finalUrl).pathname.split('/').pop() ?? '',
      );
      const originalName = name?.trim() || pathName || 'remote-image';

      // `return await`, not `return`: the finally block below awaits, and a
      // bare returned promise that rejects during that await has no handler
      // attached yet — Node reports it as an unhandled rejection and exits.
      return await this.storeBuffer(buffer, originalName);
    } finally {
      // The fetch timeout and dispatcher are both kept open until the body
      // above is fully read — clearing/closing either earlier would either
      // leave a stalled body read unbounded, or tear down the pinned
      // connection mid-stream (see createPinnedDispatcher).
      cancelTimeout();
      await dispatcher.close().catch(() => {});
    }
  }

  /**
   * `decodeURIComponent` throws `URIError` on malformed percent-encoding
   * (e.g. a lone `%`). That's just a cosmetic filename derived from the
   * URL path, so a decode failure should fall back to the raw segment
   * rather than fail the whole upload after the image was already fetched.
   */
  private safeDecodeURIComponent(value: string): string {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  /**
   * Fetches `rawUrl`, following redirects manually (rather than letting
   * fetch auto-follow them) so each hop's target is re-validated by
   * `validateRemoteImageUrl` before it is requested — otherwise a URL that
   * passes the initial SSRF check could 302 the server straight into an
   * internal address.
   *
   * Each hop's request is pinned (via `createPinnedDispatcher`) to the exact
   * address `validateRemoteImageUrl` just checked, so the connection can't
   * land somewhere else — see that method for why a second, independent
   * resolution at connect time would otherwise reopen the SSRF hole.
   *
   * The returned `dispatcher` backs the final response's body stream and
   * must stay open — and be closed by the caller — until that body has been
   * fully read. The returned `cancelTimeout` must likewise only be called
   * once that read is done: the fetch timeout stays armed through the body
   * read so a stalled/slow-dripped response can't hold the connection open
   * indefinitely (see REMOTE_FETCH_TIMEOUT_MS).
   */
  private async fetchRemoteImage(rawUrl: string): Promise<{
    response: UndiciResponse;
    finalUrl: string;
    dispatcher: Agent;
    signal: AbortSignal;
    cancelTimeout: () => void;
  }> {
    let {
      url: currentUrl,
      address,
      family,
    } = await this.validateRemoteImageUrl(rawUrl);

    for (let redirects = 0; ; redirects++) {
      const dispatcher = this.createPinnedDispatcher(address, family);
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        REMOTE_FETCH_TIMEOUT_MS,
      );
      timeout.unref?.();

      let response: UndiciResponse;
      try {
        response = await fetch(currentUrl, {
          signal: controller.signal,
          redirect: 'manual',
          dispatcher,
        });
      } catch (error) {
        clearTimeout(timeout);
        await dispatcher.close().catch(() => {});
        throw new BadRequestException(
          `Could not fetch that URL: ${(error as Error).message}`,
        );
      }

      if (response.status >= 300 && response.status < 400) {
        // This hop's body is never read — safe to clear the timeout and tear
        // its connection down immediately rather than holding either open
        // until the next hop (or the caller) closes it.
        clearTimeout(timeout);
        await dispatcher.close().catch(() => {});

        const location = response.headers.get('location');
        if (!location) {
          throw new BadRequestException(
            'That URL redirected without a Location header.',
          );
        }
        if (redirects >= MAX_REMOTE_REDIRECTS) {
          throw new BadRequestException('That URL redirected too many times.');
        }

        let redirectUrl: URL;
        try {
          redirectUrl = new URL(location, currentUrl);
        } catch {
          throw new BadRequestException(
            'That URL redirected to an invalid location.',
          );
        }

        ({
          url: currentUrl,
          address,
          family,
        } = await this.validateRemoteImageUrl(redirectUrl.toString()));
        continue;
      }

      return {
        response,
        finalUrl: currentUrl,
        dispatcher,
        signal: controller.signal,
        cancelTimeout: () => clearTimeout(timeout),
      };
    }
  }

  /**
   * Builds an outbound-connection dispatcher pinned to `address` — used so
   * the request `fetchRemoteImage` makes cannot resolve the hostname to a
   * different address than the one `validateRemoteImageUrl` just checked.
   *
   * Without this, the SSRF guard and the actual fetch each perform their own
   * DNS lookup for the same hostname: a DNS-rebinding attacker can answer the
   * first (validation) lookup with a public address and the second
   * (connection) lookup — made moments later, by a different resolver call —
   * with an internal one (e.g. the cloud metadata endpoint). Overriding the
   * connector's `lookup` to always hand back the already-validated address
   * means no second resolution ever happens; the TLS/Host hostname is
   * untouched, so certificate and virtual-host matching still work normally.
   */
  private createPinnedDispatcher(address: string, family: 4 | 6): Agent {
    return new Agent({
      connect: {
        lookup: (
          _hostname: string,
          options: LookupOptions & { all?: boolean },
          callback: (
            error: NodeJS.ErrnoException | null,
            address: string | LookupAddress[],
            family?: number,
          ) => void,
        ) => {
          if (options.all) {
            callback(null, [{ address, family }]);
          } else {
            callback(null, address, family);
          }
        },
      },
    });
  }

  private async storeBuffer(
    buffer: Buffer,
    originalname: string,
  ): Promise<UploadedMedia> {
    await this.ensureBucket();

    // Never trust the client-supplied mimetype/extension: these objects are
    // served straight from a public URL, so a mislabelled upload (e.g. GIF
    // bytes sent as text/html) would otherwise be persisted and served as
    // active content. Derive both from the file's magic bytes instead.
    const detected = detectImageType(buffer);
    if (!detected) {
      throw new UnsupportedMediaTypeException(
        'Unsupported image format — only PNG, JPEG, GIF and WebP are allowed',
      );
    }

    const key = `${randomUUID()}${detected.extension}`;

    await this.client.putObject(this.bucket, key, buffer, buffer.length, {
      'Content-Type': detected.mimeType,
      // Object keys are random UUIDs, so the original filename is stashed
      // as metadata purely so list() can display something meaningful.
      'X-Amz-Meta-Original-Name': encodeURIComponent(originalname),
    });

    return {
      key,
      url: `${this.publicUrl}/${key}`,
      name: originalname,
      mimeType: detected.mimeType,
      size: buffer.length,
    };
  }

  /**
   * Rejects with a timeout error as soon as `signal` fires, so a caller can
   * race it against a read that would otherwise hang indefinitely (e.g. a
   * server that stops sending bytes mid-body without closing the
   * connection). Not relying on the underlying fetch implementation to
   * cancel an in-flight body read itself once its signal aborts, since that
   * behavior isn't guaranteed by every fetch/stream implementation.
   */
  private onAbort(signal: AbortSignal): Promise<never> {
    return new Promise((_, reject) => {
      const fail = () =>
        reject(new BadRequestException('Timed out reading that URL'));
      if (signal.aborted) {
        fail();
        return;
      }
      signal.addEventListener('abort', fail, { once: true });
    });
  }

  /**
   * Reads a fetch Response body up to `maxBytes`, aborting the stream the
   * moment it is exceeded rather than buffering an unbounded download —
   * a malicious or misconfigured URL cannot skip the size check by
   * omitting/understating its Content-Length header. Also races every read
   * against `signal` so a body that stalls mid-stream past the caller's
   * fetch timeout is cut short instead of held open indefinitely.
   */
  private async readBodyWithLimit(
    response: UndiciResponse,
    maxBytes: number,
    signal: AbortSignal,
  ): Promise<Buffer> {
    // Created once and reused across every race below — creating a fresh
    // listener per chunk read would pile one up on `signal` per chunk for
    // the lifetime of the read.
    const aborted = this.onAbort(signal);

    const reader = (
      response.body as ReadableStream<Uint8Array> | null
    )?.getReader();
    if (!reader) {
      const buffer = Buffer.from(
        await Promise.race([response.arrayBuffer(), aborted]),
      );
      if (buffer.length > maxBytes) {
        throw new PayloadTooLargeException(
          `Remote image exceeds the ${maxBytes} byte limit`,
        );
      }
      return buffer;
    }

    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeException(
          `Remote image exceeds the ${maxBytes} byte limit`,
        );
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  }

  /**
   * Parses and resolves `rawUrl`, rejecting anything that isn't a plain
   * http(s) URL pointing at a public address, and returns the exact address
   * that resolution landed on. This is the SSRF guard for "add from URL":
   * without it, a privileged CMS user could point the server at internal
   * services (e.g. a cloud metadata endpoint) and have the response stored
   * as a "downloaded image".
   *
   * The caller must pin its actual connection to the returned `address`
   * (see `createPinnedDispatcher`) rather than letting the request resolve
   * the hostname again — otherwise this check and the real connection are
   * two independent DNS lookups, and a DNS-rebinding attacker can simply
   * answer them differently.
   */
  private async validateRemoteImageUrl(
    rawUrl: string,
  ): Promise<{ url: string; address: string; family: 4 | 6 }> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException('Enter a valid image URL.');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BadRequestException(
        'Only http:// and https:// URLs are supported.',
      );
    }

    // The WHATWG URL parser keeps IPv6 literals bracketed in `hostname`
    // (e.g. "[::1]"), which `isIP`/`dns.lookup` don't recognise — strip the
    // brackets so a bracketed literal is treated as the IP it is.
    const hostname = parsed.hostname.replace(/^\[(.+)\]$/, '$1');
    const literalFamily = isIP(hostname);
    let candidates: { address: string; family?: number }[];
    try {
      candidates = literalFamily
        ? [{ address: hostname, family: literalFamily }]
        : await lookup(hostname, { all: true });
    } catch {
      throw new BadRequestException('That URL host could not be resolved.');
    }

    if (
      candidates.length === 0 ||
      candidates.some((candidate) => isDisallowedAddress(candidate.address))
    ) {
      throw new BadRequestException(
        'That URL points to a disallowed or internal address.',
      );
    }

    const [{ address, family }] = candidates;
    return { url: parsed.toString(), address, family: family === 6 ? 6 : 4 };
  }

  /**
   * Recovers the bucket object key from a URL previously handed out by
   * `storeBuffer`/`list` (`${publicUrl}/<key>`). Callers that persist the
   * full public URL rather than a `media:<key>` token (CMS content's
   * `image`/`imageUrl`, product `images`) need this to resolve those URLs
   * back to the key `exists`/`remove` operate on. Returns null for anything
   * that isn't one of this bucket's own URLs.
   */
  keyFromUrl(url: string): string | null {
    const prefix = `${this.publicUrl}/`;
    return url.startsWith(prefix) ? url.slice(prefix.length) : null;
  }

  /**
   * The public URL for a bucket object key — the inverse of `keyFromUrl`, and
   * the same address `storeBuffer`/`list` hand out. The public website is not
   * authenticated and so cannot call `GET /media` to resolve the `media:<key>`
   * tokens the admin editor stores inside a content record's `fields`; the
   * public CMS reads use this to hand it directly renderable URLs instead.
   */
  urlFromKey(key: string): string {
    return `${this.publicUrl}/${key}`;
  }

  async remove(key: string): Promise<void> {
    await this.ensureBucket();
    await this.client.removeObject(this.bucket, key);
  }

  /**
   * Whether `key` currently exists in the bucket — used to reject a content
   * save that references a media key which has already been deleted (see
   * CmsService.assertReferencedMediaKeysExist).
   */
  async exists(key: string): Promise<boolean> {
    await this.ensureBucket();
    try {
      await this.client.statObject(this.bucket, key);
      return true;
    } catch (error) {
      if (isObjectGoneError(error)) return false;
      throw error;
    }
  }

  async list(): Promise<StoredMedia[]> {
    await this.ensureBucket();

    const objects: BucketItem[] = await new Promise((resolve, reject) => {
      const found: BucketItem[] = [];
      const stream = this.client.listObjectsV2(this.bucket, '', true);
      stream.on('data', (obj) => found.push(obj));
      stream.on('end', () => resolve(found));
      stream.on('error', (error: unknown) =>
        reject(error instanceof Error ? error : new Error(String(error))),
      );
    });

    const items = await Promise.all(
      objects
        .filter((obj): obj is BucketItem & { name: string } => !!obj.name)
        .map(async (obj): Promise<StoredMedia | null> => {
          const stat = await this.client
            .statObject(this.bucket, obj.name)
            .catch((error: unknown) => {
              // Another admin can delete an object between the listing above
              // and this stat. Drop it from the results rather than failing
              // the whole library request; surface anything else.
              if (isObjectGoneError(error)) return null;
              throw error;
            });
          if (!stat) return null;

          const meta = stat.metaData as Record<string, string> | undefined;
          const originalName = meta?.['original-name'];
          const contentType = meta?.['content-type'];

          return {
            key: obj.name,
            url: `${this.publicUrl}/${obj.name}`,
            name: originalName ? decodeURIComponent(originalName) : obj.name,
            mimeType: contentType ?? 'application/octet-stream',
            size: obj.size,
            lastModified: (obj.lastModified ?? stat.lastModified).toISOString(),
          };
        }),
    );

    return items
      .filter((item): item is StoredMedia => item !== null)
      .sort((a, b) => b.lastModified.localeCompare(a.lastModified));
  }
}
