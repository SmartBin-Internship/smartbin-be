import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { MinioService } from './minio.service';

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
