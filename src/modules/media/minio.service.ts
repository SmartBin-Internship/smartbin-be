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
import { isIP } from 'net';
import { BucketItem, Client } from 'minio';

/** Mirrors the multipart upload limit in MediaController (10MB). */
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;

/** How long a single remote-image fetch may run before it is aborted. */
const REMOTE_FETCH_TIMEOUT_MS = 10_000;

/** Redirect hops allowed while fetching a remote image (see uploadFromUrl). */
const MAX_REMOTE_REDIRECTS = 5;

/**
 * True when `address` (an IPv4/IPv6 literal, as returned by DNS resolution)
 * falls inside a loopback, private, link-local, or "this network" range.
 * Used to stop the "add image from URL" feature from being used as an SSRF
 * pivot against the server's own host or internal network (e.g. a cloud
 * metadata endpoint at 169.254.169.254).
 */
function isDisallowedAddress(address: string): boolean {
  const ipv4 = address.startsWith('::ffff:') ? address.slice(7) : address;

  if (isIP(ipv4) === 4) {
    const [a, b] = ipv4.split('.').map(Number);
    if (a === 127) return true; // loopback
    if (a === 10) return true; // private
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
    if (a === 0) return true; // "this network"
    return false;
  }

  const lower = address.toLowerCase();
  if (lower === '::1') return true; // loopback
  if (lower.startsWith('fe80:')) return true; // link-local
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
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
    const { response, finalUrl } = await this.fetchRemoteImage(rawUrl);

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

    const buffer = await this.readBodyWithLimit(response, MAX_FILE_SIZE_BYTES);

    const pathName = decodeURIComponent(
      new URL(finalUrl).pathname.split('/').pop() ?? '',
    );
    const originalName = name?.trim() || pathName || 'remote-image';

    return this.storeBuffer(buffer, originalName);
  }

  /**
   * Fetches `rawUrl`, following redirects manually (rather than letting
   * fetch auto-follow them) so each hop's target is re-validated by
   * `validateRemoteImageUrl` before it is requested — otherwise a URL that
   * passes the initial SSRF check could 302 the server straight into an
   * internal address.
   */
  private async fetchRemoteImage(
    rawUrl: string,
  ): Promise<{ response: Response; finalUrl: string }> {
    let currentUrl = await this.validateRemoteImageUrl(rawUrl);

    for (let redirects = 0; ; redirects++) {
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        REMOTE_FETCH_TIMEOUT_MS,
      );
      timeout.unref?.();

      let response: Response;
      try {
        response = await fetch(currentUrl, {
          signal: controller.signal,
          redirect: 'manual',
        });
      } catch (error) {
        throw new BadRequestException(
          `Could not fetch that URL: ${(error as Error).message}`,
        );
      } finally {
        clearTimeout(timeout);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new BadRequestException(
            'That URL redirected without a Location header.',
          );
        }
        if (redirects >= MAX_REMOTE_REDIRECTS) {
          throw new BadRequestException('That URL redirected too many times.');
        }
        currentUrl = await this.validateRemoteImageUrl(
          new URL(location, currentUrl).toString(),
        );
        continue;
      }

      return { response, finalUrl: currentUrl };
    }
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
   * Reads a fetch Response body up to `maxBytes`, aborting the stream the
   * moment it is exceeded rather than buffering an unbounded download —
   * a malicious or misconfigured URL cannot skip the size check by
   * omitting/understating its Content-Length header.
   */
  private async readBodyWithLimit(
    response: Response,
    maxBytes: number,
  ): Promise<Buffer> {
    const reader = response.body?.getReader();
    if (!reader) {
      const buffer = Buffer.from(await response.arrayBuffer());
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
      const { done, value } = await reader.read();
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
   * http(s) URL pointing at a public address. This is the SSRF guard for
   * "add from URL": without it, a privileged CMS user could point the
   * server at internal services (e.g. a cloud metadata endpoint) and have
   * the response stored as a "downloaded image".
   */
  private async validateRemoteImageUrl(rawUrl: string): Promise<string> {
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
    let addresses: string[];
    try {
      addresses = isIP(hostname)
        ? [hostname]
        : (await lookup(hostname, { all: true })).map((entry) => entry.address);
    } catch {
      throw new BadRequestException('That URL host could not be resolved.');
    }

    if (addresses.length === 0 || addresses.some(isDisallowedAddress)) {
      throw new BadRequestException(
        'That URL points to a disallowed or internal address.',
      );
    }

    return parsed.toString();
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
