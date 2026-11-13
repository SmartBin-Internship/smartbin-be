import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { BadRequestException, Logger } from '@nestjs/common';
jest.mock('undici', () => ({
  ...jest.requireActual('undici'),
  fetch: jest.fn(),
}));
import { Agent, fetch } from 'undici';
import { MinioService } from './minio.service';

const fetchMock = fetch as jest.Mock;

const mockClient = {
  bucketExists: jest.fn(),
  makeBucket: jest.fn(),
  setBucketPolicy: jest.fn(),
  putObject: jest.fn(),
  removeObject: jest.fn(),
  listObjectsV2: jest.fn(),
  statObject: jest.fn(),
};

jest.mock('minio', () => ({
  Client: jest.fn(() => mockClient),
}));

jest.mock('crypto', () => ({
  ...jest.requireActual('crypto'),
  randomUUID: () => 'fixed-uuid',
}));

jest.mock('dns/promises', () => ({ lookup: jest.fn() }));
import { lookup as dnsLookup } from 'dns/promises';
const dnsMock = { lookup: dnsLookup as jest.Mock };

/** Builds a minimal fetch Response stub for uploadFromUrl's tests. */
function fakeRemoteResponse(options: {
  ok?: boolean;
  status?: number;
  headers?: Record<string, string>;
  bodyChunks?: Buffer[];
  noBody?: boolean;
}): Response {
  const headers = new Map(
    Object.entries(options.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const chunks = options.bodyChunks ?? [];
  let index = 0;

  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    headers: { get: (key: string) => headers.get(key.toLowerCase()) ?? null },
    body: options.noBody
      ? undefined
      : {
          getReader: () => ({
            read: async () => {
              if (index < chunks.length) {
                return { done: false, value: chunks[index++] };
              }
              return { done: true, value: undefined };
            },
            cancel: async () => {},
          }),
        },
    arrayBuffer: async () => {
      const buf = Buffer.concat(chunks);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
  } as unknown as Response;
}

type StreamHandlers = {
  data?: (obj: unknown) => void;
  end?: () => void;
  error?: (err: Error) => void;
};

// Minimal buffers carrying the real magic bytes of each accepted format.
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const GIF_BYTES = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(6)]);
const WEBP_BYTES = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4), // little-endian file size — irrelevant to detection
  Buffer.from('WEBP'),
]);

const fakeStream = (objects: unknown[], error?: Error) => {
  const handlers: StreamHandlers = {};
  const stream = {
    on(event: 'data' | 'end' | 'error', cb: (arg?: any) => void) {
      handlers[event] = cb as never;
      if (event === 'error') {
        // All handlers are registered by now — emit synchronously.
        if (error) {
          handlers.error?.(error);
        } else {
          objects.forEach((o) => handlers.data?.(o));
          handlers.end?.();
        }
      }
      return stream;
    },
  };
  return stream;
};

describe('MinioService', () => {
  const build = async (
    configValues: Record<string, unknown> = {},
  ): Promise<MinioService> => {
    const config = {
      get: jest.fn((key: string, def?: unknown) =>
        key in configValues ? configValues[key] : def,
      ),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [MinioService, { provide: ConfigService, useValue: config }],
    }).compile();
    return module.get(MinioService);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    // The "connection error" path logs at error level by design — keep it
    // out of the test run's console output.
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterAll(() => jest.restoreAllMocks());

  describe('constructor', () => {
    it('computes a public URL from endpoint/port when none is configured', async () => {
      const service = await build();
      mockClient.putObject.mockResolvedValue(undefined);

      const result = await service.upload({
        originalname: 'logo.png',
        buffer: PNG_BYTES,
        size: PNG_BYTES.length,
        mimetype: 'image/png',
      } as Express.Multer.File);

      expect(result.url).toBe(
        'http://localhost:9000/smartbin-media/fixed-uuid.png',
      );
    });

    it('honours an explicit MINIO_PUBLIC_URL and SSL', async () => {
      const service = await build({
        MINIO_USE_SSL: 'true',
        MINIO_PUBLIC_URL: 'https://cdn.example.com/media',
        MINIO_BUCKET: 'bucket-x',
      });
      mockClient.putObject.mockResolvedValue(undefined);

      const result = await service.upload({
        originalname: 'a.jpg',
        buffer: JPEG_BYTES,
        size: JPEG_BYTES.length,
        mimetype: 'image/jpeg',
      } as Express.Multer.File);

      expect(result.url).toBe('https://cdn.example.com/media/fixed-uuid.jpg');
    });
  });

  describe('onModuleInit', () => {
    it('creates the bucket when it does not exist and sets a public-read policy', async () => {
      const service = await build();
      mockClient.bucketExists.mockResolvedValue(false);
      mockClient.makeBucket.mockResolvedValue(undefined);
      mockClient.setBucketPolicy.mockResolvedValue(undefined);

      await service.onModuleInit();

      expect(mockClient.makeBucket).toHaveBeenCalledWith('smartbin-media');
      expect(mockClient.setBucketPolicy).toHaveBeenCalledWith(
        'smartbin-media',
        expect.stringContaining('s3:GetObject'),
      );
    });

    it('skips bucket creation when it already exists', async () => {
      const service = await build();
      mockClient.bucketExists.mockResolvedValue(true);
      mockClient.setBucketPolicy.mockResolvedValue(undefined);

      await service.onModuleInit();

      expect(mockClient.makeBucket).not.toHaveBeenCalled();
      expect(mockClient.setBucketPolicy).toHaveBeenCalled();
    });

    it('swallows connection errors so the app can still boot', async () => {
      const service = await build();
      mockClient.bucketExists.mockRejectedValue(new Error('ECONNREFUSED'));

      await expect(service.onModuleInit()).resolves.toBeUndefined();
    });

    it('bounds startup when MinIO connects but never responds, and retries later', async () => {
      const service = await build({ MINIO_INIT_TIMEOUT_MS: 20 });
      // Connection accepted, request never answered.
      mockClient.bucketExists.mockReturnValueOnce(new Promise(() => {}));

      // Startup must not hang on the stalled request.
      await expect(service.onModuleInit()).resolves.toBeUndefined();
      expect(mockClient.setBucketPolicy).not.toHaveBeenCalled();

      // The stalled attempt released the init slot: the next call retries.
      mockClient.bucketExists.mockResolvedValue(true);
      mockClient.setBucketPolicy.mockResolvedValue(undefined);
      mockClient.putObject.mockResolvedValue(undefined);

      const result = await service.upload({
        originalname: 'a.png',
        buffer: PNG_BYTES,
        size: PNG_BYTES.length,
        mimetype: 'image/png',
      } as Express.Multer.File);

      expect(result.key).toBe('fixed-uuid.png');
      expect(mockClient.setBucketPolicy).toHaveBeenCalledTimes(1);
    });

    it('re-runs initialization on the next operation after a startup failure', async () => {
      const service = await build();
      mockClient.bucketExists
        .mockRejectedValueOnce(new Error('ECONNREFUSED'))
        .mockResolvedValue(true);
      mockClient.setBucketPolicy.mockResolvedValue(undefined);
      mockClient.putObject.mockResolvedValue(undefined);

      // MinIO is unreachable at boot — startup still succeeds, nothing set up.
      await service.onModuleInit();
      expect(mockClient.setBucketPolicy).not.toHaveBeenCalled();

      // MinIO recovers: the next upload retries init and goes through.
      const result = await service.upload({
        originalname: 'a.png',
        buffer: PNG_BYTES,
        size: PNG_BYTES.length,
        mimetype: 'image/png',
      } as Express.Multer.File);

      expect(result.key).toBe('fixed-uuid.png');
      expect(mockClient.setBucketPolicy).toHaveBeenCalledTimes(1);
      expect(mockClient.putObject).toHaveBeenCalledTimes(1);
    });

    it('initializes the bucket only once across successive operations', async () => {
      const service = await build();
      mockClient.bucketExists.mockResolvedValue(true);
      mockClient.setBucketPolicy.mockResolvedValue(undefined);
      mockClient.putObject.mockResolvedValue(undefined);
      mockClient.removeObject.mockResolvedValue(undefined);

      await service.onModuleInit();
      await service.upload({
        originalname: 'a.png',
        buffer: PNG_BYTES,
        size: PNG_BYTES.length,
        mimetype: 'image/png',
      } as Express.Multer.File);
      await service.remove('a.png');

      expect(mockClient.bucketExists).toHaveBeenCalledTimes(1);
      expect(mockClient.setBucketPolicy).toHaveBeenCalledTimes(1);
    });
  });

  describe('upload', () => {
    it('names the object from the detected type, ignoring the original filename', async () => {
      const service = await build();
      mockClient.putObject.mockResolvedValue(undefined);

      const result = await service.upload({
        originalname: 'noextension',
        buffer: GIF_BYTES,
        size: GIF_BYTES.length,
        mimetype: 'image/gif',
      } as Express.Multer.File);

      expect(result.key).toBe('fixed-uuid.gif');
      expect(result).toMatchObject({
        name: 'noextension',
        mimeType: 'image/gif',
        size: GIF_BYTES.length,
      });
      expect(mockClient.putObject).toHaveBeenCalledWith(
        'smartbin-media',
        'fixed-uuid.gif',
        expect.any(Buffer),
        GIF_BYTES.length,
        expect.objectContaining({ 'Content-Type': 'image/gif' }),
      );
    });

    it('stores the magic-byte MIME type and extension, not the client-supplied ones', async () => {
      const service = await build();
      mockClient.putObject.mockResolvedValue(undefined);

      // GIF bytes smuggled in under an active content type and an .html name.
      const result = await service.upload({
        originalname: 'payload.html',
        buffer: GIF_BYTES,
        size: GIF_BYTES.length,
        mimetype: 'text/html',
      } as Express.Multer.File);

      expect(result.key).toBe('fixed-uuid.gif');
      expect(result.mimeType).toBe('image/gif');
      expect(mockClient.putObject).toHaveBeenCalledWith(
        'smartbin-media',
        'fixed-uuid.gif',
        expect.any(Buffer),
        GIF_BYTES.length,
        expect.objectContaining({ 'Content-Type': 'image/gif' }),
      );
    });

    it('recognises WebP by its RIFF/WEBP header', async () => {
      const service = await build();
      mockClient.putObject.mockResolvedValue(undefined);

      const result = await service.upload({
        originalname: 'pic',
        buffer: WEBP_BYTES,
        size: WEBP_BYTES.length,
        mimetype: 'application/octet-stream',
      } as Express.Multer.File);

      expect(result.key).toBe('fixed-uuid.webp');
      expect(result.mimeType).toBe('image/webp');
    });

    it('rejects a file whose bytes are not a supported image', async () => {
      const service = await build();
      mockClient.putObject.mockResolvedValue(undefined);

      await expect(
        service.upload({
          originalname: 'a.png',
          buffer: Buffer.from('<!doctype html><script>alert(1)</script>'),
          size: 40,
          mimetype: 'image/png',
        } as Express.Multer.File),
      ).rejects.toThrow(/Unsupported image format/);

      expect(mockClient.putObject).not.toHaveBeenCalled();
    });
  });

  describe('uploadFromUrl', () => {
    beforeEach(() => {
      fetchMock.mockReset();
      dnsMock.lookup.mockReset();
      mockClient.putObject.mockResolvedValue(undefined);
    });

    it('rejects an unparsable URL without calling fetch', async () => {
      const service = await build();

      await expect(service.uploadFromUrl('not a url')).rejects.toThrow(
        /valid image URL/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a non-http(s) protocol', async () => {
      const service = await build();

      await expect(
        service.uploadFromUrl('ftp://example.com/a.png'),
      ).rejects.toThrow(/http:\/\/ and https:\/\//);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['127.0.0.1', 'loopback'],
      ['10.0.0.5', 'private 10/8'],
      ['172.16.0.5', 'private 172.16/12'],
      ['192.168.1.5', 'private 192.168/16'],
      ['169.254.169.254', 'link-local / cloud metadata'],
      ['0.0.0.1', '"this network"'],
      ['198.18.0.1', 'IANA benchmarking space 198.18.0.0/15'],
      [
        '198.19.255.254',
        'IANA benchmarking space 198.18.0.0/15 (top of range)',
      ],
      ['192.0.2.1', 'documentation space 192.0.2.0/24 (TEST-NET-1)'],
      ['198.51.100.1', 'documentation space 198.51.100.0/24 (TEST-NET-2)'],
      ['203.0.113.1', 'documentation space 203.0.113.0/24 (TEST-NET-3)'],
      ['240.0.0.1', 'reserved for future use 240.0.0.0/4'],
      ['255.255.255.255', 'broadcast'],
      ['224.0.0.1', 'multicast'],
      ['100.64.0.1', 'carrier-grade NAT 100.64/10'],
    ])('rejects an IP-literal host resolving to %s (%s)', async (ip) => {
      const service = await build();

      await expect(service.uploadFromUrl(`http://${ip}/a.png`)).rejects.toThrow(
        /disallowed or internal address/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('allows an IP-literal host resolving to an ordinary public address', async () => {
      const service = await build();
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }),
      );

      const result = await service.uploadFromUrl('http://93.184.216.34/a.png');

      expect(result.mimeType).toBe('image/png');
    });

    it.each(['::1', 'fe80::1', 'fc00::1', 'fd12::1'])(
      'rejects an IPv6-literal host resolving to %s',
      async (ip) => {
        const service = await build();

        await expect(
          service.uploadFromUrl(`http://[${ip}]/a.png`),
        ).rejects.toThrow(/disallowed or internal address/);
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['::ffff:7f00:1', '127.0.0.1 loopback, hex-group IPv4-mapped form'],
      ['::ffff:127.0.0.1', '127.0.0.1 loopback, dotted IPv4-mapped form'],
      ['::ffff:a9fe:a9fe', '169.254.169.254 cloud metadata, hex-group form'],
      ['::ffff:a00:1', '10.0.0.1 private, hex-group form'],
      ['::ffff:ac10:1', '172.16.0.1 private, hex-group form'],
      ['::ffff:c0a8:101', '192.168.1.1 private, hex-group form'],
    ])('rejects an IPv4-mapped IPv6-literal host encoding %s', async (ip) => {
      const service = await build();

      await expect(
        service.uploadFromUrl(`http://[${ip}]/a.png`),
      ).rejects.toThrow(/disallowed or internal address/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a hostname that resolves to a private address via DNS', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);

      await expect(
        service.uploadFromUrl('http://internal.example.com/a.png'),
      ).rejects.toThrow(/disallowed or internal address/);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a hostname that fails to resolve', async () => {
      const service = await build();
      dnsMock.lookup.mockRejectedValue(new Error('ENOTFOUND'));

      await expect(
        service.uploadFromUrl('http://nowhere.example.com/a.png'),
      ).rejects.toThrow(/could not be resolved/);
    });

    it('fetches, detects and stores a public image URL, naming it from the path', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }),
      );

      const result = await service.uploadFromUrl(
        'http://example.com/banners/hero.png',
      );

      expect(result).toMatchObject({
        key: 'fixed-uuid.png',
        name: 'hero.png',
        mimeType: 'image/png',
      });
      expect(mockClient.putObject).toHaveBeenCalledWith(
        'smartbin-media',
        'fixed-uuid.png',
        expect.any(Buffer),
        PNG_BYTES.length,
        expect.objectContaining({ 'Content-Type': 'image/png' }),
      );
    });

    it('prefers an explicit name over the URL path', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }),
      );

      const result = await service.uploadFromUrl(
        'http://example.com/banners/hero.png',
        'custom-name.png',
      );

      expect(result.name).toBe('custom-name.png');
    });

    it('falls back to a generic name when the URL has no path segment', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }),
      );

      const result = await service.uploadFromUrl('http://example.com/');

      expect(result.name).toBe('remote-image');
    });

    it('falls back to the raw path segment when it has malformed percent-encoding', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }),
      );

      const result = await service.uploadFromUrl('http://example.com/%.png');

      expect(result.name).toBe('%.png');
    });

    it('follows a same-origin redirect and re-validates the target', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock
        .mockResolvedValueOnce(
          fakeRemoteResponse({
            status: 302,
            headers: { location: 'http://example.com/final.png' },
          }),
        )
        .mockResolvedValueOnce(fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }));

      const result = await service.uploadFromUrl('http://example.com/redirect');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(result.name).toBe('final.png');
    });

    it('pins every fetch to a dispatcher bound to the address that was DNS-checked, and closes it once done', async () => {
      // Guards against DNS rebinding: if the connection instead re-resolved
      // the hostname itself, an attacker could answer the validation lookup
      // here with a public address and a later connection lookup with an
      // internal one. Pinning means only this one resolved address is ever
      // reachable, no matter what the hostname "really" resolves to.
      const service = await build();
      const closeSpy = jest
        .spyOn(Agent.prototype, 'close')
        .mockResolvedValue(undefined);
      dnsMock.lookup.mockResolvedValue([
        { address: '93.184.216.34', family: 4 },
      ]);
      fetchMock
        .mockResolvedValueOnce(
          fakeRemoteResponse({
            status: 302,
            headers: { location: 'http://example.com/final.png' },
          }),
        )
        .mockResolvedValueOnce(fakeRemoteResponse({ bodyChunks: [PNG_BYTES] }));

      await service.uploadFromUrl('http://example.com/redirect');

      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [, init] of fetchMock.mock.calls) {
        expect((init as { dispatcher: unknown }).dispatcher).toBeInstanceOf(
          Agent,
        );
      }
      // One dispatcher per hop (redirect hop + final hop) — each closed
      // exactly once: the redirect hop right away, the final hop only after
      // its body was fully read.
      expect(closeSpy).toHaveBeenCalledTimes(2);

      closeSpy.mockRestore();
    });

    it('rejects a redirect into a disallowed address', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValueOnce(
        fakeRemoteResponse({
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data' },
        }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/redirect'),
      ).rejects.toThrow(/disallowed or internal address/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('rejects a redirect with a malformed Location header as a bad request, not a 500', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValueOnce(
        fakeRemoteResponse({
          status: 302,
          // Unparsable even as a relative reference against currentUrl —
          // `new URL(location, currentUrl)` throws on this.
          headers: { location: 'http://[' },
        }),
      );

      const upload = service.uploadFromUrl('http://example.com/redirect');
      await expect(upload).rejects.toBeInstanceOf(BadRequestException);
      await expect(upload).rejects.toThrow(/invalid location/);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('rejects a redirect with no Location header', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValueOnce(fakeRemoteResponse({ status: 302 }));

      await expect(
        service.uploadFromUrl('http://example.com/redirect'),
      ).rejects.toThrow(/redirected without a Location/);
    });

    it('rejects a URL that redirects too many times', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({
          status: 302,
          headers: { location: 'http://example.com/next' },
        }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/start'),
      ).rejects.toThrow(/redirected too many times/);
    });

    it('rejects a non-2xx, non-redirect response', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ ok: false, status: 404 }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/missing.png'),
      ).rejects.toThrow(/HTTP 404/);
    });

    it('rejects a network error while fetching', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockRejectedValue(new Error('ECONNRESET'));

      await expect(
        service.uploadFromUrl('http://example.com/a.png'),
      ).rejects.toThrow(/Could not fetch that URL/);
    });

    it('rejects a Content-Length above the size limit before reading the body', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({
          headers: { 'content-length': String(11 * 1024 * 1024) },
        }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/huge.png'),
      ).rejects.toThrow(/exceeds the .* byte limit/);
    });

    it('aborts a stream that exceeds the size limit despite a missing Content-Length', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      const oversizedChunk = Buffer.alloc(11 * 1024 * 1024, 1);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [oversizedChunk] }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/huge.png'),
      ).rejects.toThrow(/exceeds the .* byte limit/);
      expect(mockClient.putObject).not.toHaveBeenCalled();
    });

    it('aborts a body read that stalls past the fetch timeout', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        body: {
          getReader: () => ({
            read: () => new Promise(() => {}), // never resolves
            cancel: async () => {},
          }),
        },
      });
      // The real undici Agent this pins the request to would otherwise hang
      // indefinitely once fake timers are active (its own internal cleanup
      // relies on real timers) — stub it out since draining a real
      // connection pool isn't what this test is exercising.
      const closeSpy = jest
        .spyOn(Agent.prototype, 'close')
        .mockResolvedValue(undefined);

      jest.useFakeTimers();
      try {
        const upload = service.uploadFromUrl('http://example.com/slow.png');
        // Attach the rejection assertion before advancing the clock, so a
        // handler is already in place the instant the timeout fires.
        const assertion = expect(upload).rejects.toThrow(/timed out/i);
        await jest.advanceTimersByTimeAsync(10_000);
        await assertion;
      } finally {
        jest.useRealTimers();
        closeSpy.mockRestore();
      }
      expect(mockClient.putObject).not.toHaveBeenCalled();
    });

    it('reads the body via arrayBuffer() when the response has no stream reader', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({ bodyChunks: [PNG_BYTES], noBody: true }),
      );

      const result = await service.uploadFromUrl('http://example.com/a.png');

      expect(result.mimeType).toBe('image/png');
    });

    it('rejects an unsupported image format fetched from a URL', async () => {
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({
          bodyChunks: [Buffer.from('<!doctype html>not an image')],
        }),
      );

      await expect(
        service.uploadFromUrl('http://example.com/a.png'),
      ).rejects.toThrow(/Unsupported image format/);
    });

    it('does not leak an unhandled rejection while the dispatcher closes', async () => {
      // Regression: a bare `return this.storeBuffer(...)` inside try/finally
      // left its rejection unhandled while the finally block awaited
      // dispatcher.close(), which crashed the whole process.
      const service = await build();
      dnsMock.lookup.mockResolvedValue([{ address: '93.184.216.34' }]);
      fetchMock.mockResolvedValue(
        fakeRemoteResponse({
          bodyChunks: [Buffer.from('<!doctype html>not an image')],
        }),
      );
      const closeSpy = jest
        .spyOn(Agent.prototype, 'close')
        .mockImplementation(
          () => new Promise<void>((resolve) => setImmediate(resolve)),
        );
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      try {
        await expect(
          service.uploadFromUrl('http://example.com/a.png'),
        ).rejects.toThrow(/Unsupported image format/);
        await new Promise((resolve) => setImmediate(resolve));
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', onUnhandled);
        closeSpy.mockRestore();
      }
    });
  });

  describe('remove', () => {
    it('delegates to removeObject', async () => {
      const service = await build();
      mockClient.removeObject.mockResolvedValue(undefined);

      await service.remove('some-key.png');

      expect(mockClient.removeObject).toHaveBeenCalledWith(
        'smartbin-media',
        'some-key.png',
      );
    });
  });

  describe('list', () => {
    it('stats each object, skips nameless entries, decodes metadata and sorts newest first', async () => {
      const service = await build();
      mockClient.listObjectsV2.mockReturnValue(
        fakeStream([
          { name: 'old.png', size: 10, lastModified: new Date('2026-01-01') },
          { name: 'new.png', size: 20, lastModified: new Date('2026-02-01') },
          { size: 0 }, // nameless — filtered out
        ]),
      );
      mockClient.statObject.mockImplementation((_bucket: string, key: string) =>
        Promise.resolve({
          lastModified: new Date('2020-01-01'),
          metaData:
            key === 'new.png'
              ? {
                  'original-name': encodeURIComponent('My Photo.png'),
                  'content-type': 'image/png',
                }
              : {},
        }),
      );

      const result = await service.list();

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        key: 'new.png',
        name: 'My Photo.png',
        mimeType: 'image/png',
      });
      expect(result[1]).toMatchObject({
        key: 'old.png',
        name: 'old.png',
        mimeType: 'application/octet-stream',
      });
    });

    it('skips an object deleted between listing and stat, keeping the rest', async () => {
      const service = await build();
      mockClient.listObjectsV2.mockReturnValue(
        fakeStream([
          { name: 'gone.png', size: 10, lastModified: new Date('2026-01-01') },
          { name: 'kept.png', size: 20, lastModified: new Date('2026-02-01') },
        ]),
      );
      mockClient.statObject.mockImplementation(
        (_bucket: string, key: string) => {
          if (key === 'gone.png') {
            return Promise.reject(
              Object.assign(new Error('Not Found'), {
                code: 'NotFound',
              }),
            );
          }
          return Promise.resolve({
            lastModified: new Date('2020-01-01'),
            metaData: { 'content-type': 'image/png' },
          });
        },
      );

      const result = await service.list();

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({ key: 'kept.png' });
    });

    it('still fails the request on a non-not-found stat error', async () => {
      const service = await build();
      mockClient.listObjectsV2.mockReturnValue(
        fakeStream([
          { name: 'a.png', size: 10, lastModified: new Date('2026-01-01') },
        ]),
      );
      mockClient.statObject.mockRejectedValue(
        Object.assign(new Error('AccessDenied'), { code: 'AccessDenied' }),
      );

      await expect(service.list()).rejects.toThrow('AccessDenied');
    });

    it('rejects when the object stream errors', async () => {
      const service = await build();
      mockClient.listObjectsV2.mockReturnValue(
        fakeStream([], new Error('stream boom')),
      );

      await expect(service.list()).rejects.toThrow('stream boom');
    });
  });
});
