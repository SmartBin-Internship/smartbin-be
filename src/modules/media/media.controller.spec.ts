import { ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { MediaController } from './media.controller';
import { MinioService } from './minio.service';
import { CmsService } from '../cms/cms.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';

describe('MediaController', () => {
  let controller: MediaController;
  const minioService = {
    list: jest.fn(),
    upload: jest.fn(),
    remove: jest.fn(),
  };
  const cmsService = {
    deleteMediaObject: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [MediaController],
      providers: [
        { provide: MinioService, useValue: minioService },
        { provide: CmsService, useValue: cmsService },
      ],
    }).compile();
    controller = module.get(MediaController);
  });

  afterEach(() => jest.clearAllMocks());

  it('list() delegates to the service', () => {
    const items = [{ key: 'a.png' }];
    minioService.list.mockReturnValue(items);
    expect(controller.list()).toBe(items);
  });

  it('upload() forwards the parsed file to the service', async () => {
    const file = { originalname: 'a.png' } as Express.Multer.File;
    minioService.upload.mockResolvedValue({ key: 'uuid.png' });
    const res = await controller.upload(file);
    expect(minioService.upload).toHaveBeenCalledWith(file);
    expect(res).toEqual({ key: 'uuid.png' });
  });

  it('remove() delegates to CmsService.deleteMediaObject with a remover for this key', async () => {
    cmsService.deleteMediaObject.mockImplementation(
      async (key: string, removeFn: () => Promise<void>) => {
        await removeFn();
      },
    );
    minioService.remove.mockResolvedValue(undefined);

    const res = await controller.remove('uuid.png');

    expect(cmsService.deleteMediaObject).toHaveBeenCalledWith(
      'uuid.png',
      expect.any(Function),
    );
    expect(minioService.remove).toHaveBeenCalledWith('uuid.png');
    expect(res).toEqual({ key: 'uuid.png', deleted: true });
  });

  it('remove() rejects without deleting when CmsService reports the key is still referenced', async () => {
    cmsService.deleteMediaObject.mockRejectedValue(
      new ConflictException('still referenced'),
    );

    await expect(controller.remove('uuid.png')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(minioService.remove).not.toHaveBeenCalled();
  });

  // Regression: the ParseFilePipe only runs on the real multipart route, so
  // these cases go through Nest end-to-end rather than calling upload() directly.
  describe('POST /media (multipart pipe)', () => {
    let app: INestApplication;
    // 1x1 transparent PNG.
    const pngBuffer = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const svgBuffer = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>',
      'utf8',
    );

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [MediaController],
        providers: [
          { provide: MinioService, useValue: minioService },
          { provide: CmsService, useValue: cmsService },
        ],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(RolesGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = module.createNestApplication();
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it('accepts a real PNG upload', async () => {
      minioService.upload.mockResolvedValue({ key: 'uuid.png' });

      await request(app.getHttpServer())
        .post('/media')
        .attach('file', pngBuffer, {
          filename: 'a.png',
          contentType: 'image/png',
        })
        .expect(201);

      expect(minioService.upload).toHaveBeenCalledTimes(1);
    });

    it('rejects an SVG upload (unsupported media type)', async () => {
      await request(app.getHttpServer())
        .post('/media')
        .attach('file', svgBuffer, {
          filename: 'a.svg',
          contentType: 'image/svg+xml',
        })
        .expect(400);

      expect(minioService.upload).not.toHaveBeenCalled();
    });

    it('aborts an oversized upload while streaming, before buffering it all', async () => {
      // 11MB > the 10MB Multer fileSize limit, so the stream is cut off and
      // rejected by Multer itself rather than by the ParseFile size validator.
      const oversized = Buffer.alloc(11 * 1024 * 1024, 0);

      await request(app.getHttpServer())
        .post('/media')
        .attach('file', oversized, {
          filename: 'big.png',
          contentType: 'image/png',
        })
        .expect(413);

      expect(minioService.upload).not.toHaveBeenCalled();
    });
  });
});
