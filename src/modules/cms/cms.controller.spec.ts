import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { CmsController } from './cms.controller';
import { CmsService } from './cms.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ValidationPipe } from '../../common/pipes/validation.pipe';

describe('CmsController', () => {
  let controller: CmsController;
  const cmsService = {
    listContent: jest.fn(),
    getContent: jest.fn(),
    createContent: jest.fn(),
    updateContent: jest.fn(),
    batchUpdateContent: jest.fn(),
    removeContent: jest.fn(),
    listProducts: jest.fn(),
    getProduct: jest.fn(),
    createProduct: jest.fn(),
    updateProduct: jest.fn(),
    removeProduct: jest.fn(),
    listFaqs: jest.fn(),
    getFaq: jest.fn(),
    createFaq: jest.fn(),
    updateFaq: jest.fn(),
    removeFaq: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CmsController],
      providers: [{ provide: CmsService, useValue: cmsService }],
    }).compile();
    controller = module.get(CmsController);
  });

  afterEach(() => jest.clearAllMocks());

  const dto = { title: 'x' } as never;
  const id = '11111111-1111-1111-1111-111111111111';
  // Deletes carry the same optimistic-concurrency precondition every PATCH
  // does — see `DeleteCmsRecordDto`.
  const deleteQuery = { version: 3 };

  it.each([
    ['listContent', () => controller.listContent(), []],
    ['getContent', () => controller.getContent(id), [id]],
    ['createContent', () => controller.createContent(dto), [dto]],
    ['updateContent', () => controller.updateContent(id, dto), [id, dto]],
    ['batchUpdateContent', () => controller.batchUpdateContent(dto), [dto]],
    [
      'removeContent',
      () => controller.removeContent(id, deleteQuery),
      [id, deleteQuery.version],
    ],
    ['listProducts', () => controller.listProducts(), []],
    ['getProduct', () => controller.getProduct(id), [id]],
    ['createProduct', () => controller.createProduct(dto), [dto]],
    ['updateProduct', () => controller.updateProduct(id, dto), [id, dto]],
    [
      'removeProduct',
      () => controller.removeProduct(id, deleteQuery),
      [id, deleteQuery.version],
    ],
    ['listFaqs', () => controller.listFaqs(), []],
    ['getFaq', () => controller.getFaq(id), [id]],
    ['createFaq', () => controller.createFaq(dto), [dto]],
    ['updateFaq', () => controller.updateFaq(id, dto), [id, dto]],
    [
      'removeFaq',
      () => controller.removeFaq(id, deleteQuery),
      [id, deleteQuery.version],
    ],
  ] as [keyof typeof cmsService, () => unknown, unknown[]][])(
    '%s() delegates to the service with the same arguments',
    (method, call, args) => {
      cmsService[method].mockReturnValue('result');
      expect(call()).toBe('result');
      expect(cmsService[method]).toHaveBeenCalledWith(...args);
    },
  );

  // Regression: `PATCH contents/batch` and `PATCH contents/:id` overlap, and
  // the `:id` route's ParseUUIDPipe would reject "batch" as a malformed id —
  // so the literal route has to be declared (and therefore matched) first.
  // Route matching only happens through the real router, not a direct call.
  describe('PATCH /cms/contents/batch (route matching)', () => {
    let app: INestApplication;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [CmsController],
        providers: [{ provide: CmsService, useValue: cmsService }],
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

    it('reaches the batch handler rather than the single-record route', async () => {
      cmsService.batchUpdateContent.mockResolvedValue([]);
      const body = { items: [{ id, version: 1, status: 'published' }] };

      await request(app.getHttpServer())
        .patch('/cms/contents/batch')
        .send(body)
        .expect(200);

      expect(cmsService.batchUpdateContent).toHaveBeenCalledWith(body);
      expect(cmsService.updateContent).not.toHaveBeenCalled();
    });
  });

  // The optimistic-concurrency contract only holds if the version actually
  // has to be on the wire — a delete that can be sent without one would let a
  // stale admin destroy a record another admin has since edited.
  describe('DELETE with a version precondition', () => {
    let app: INestApplication;

    beforeEach(async () => {
      const module: TestingModule = await Test.createTestingModule({
        controllers: [CmsController],
        providers: [{ provide: CmsService, useValue: cmsService }],
      })
        .overrideGuard(JwtAuthGuard)
        .useValue({ canActivate: () => true })
        .overrideGuard(RolesGuard)
        .useValue({ canActivate: () => true })
        .compile();

      app = module.createNestApplication();
      app.useGlobalPipes(new ValidationPipe());
      await app.init();
    });

    afterEach(async () => {
      await app.close();
    });

    it.each(['products', 'contents'] as const)(
      'rejects DELETE /cms/%s/:id with no version',
      async (path) => {
        await request(app.getHttpServer())
          .delete(`/cms/${path}/${id}`)
          .expect(400);

        expect(cmsService.removeProduct).not.toHaveBeenCalled();
        expect(cmsService.removeContent).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['products', 'removeProduct'],
      ['contents', 'removeContent'],
    ] as const)(
      'passes the version from DELETE /cms/%s/:id through as a number',
      async (path, method) => {
        cmsService[method].mockResolvedValue(undefined);

        await request(app.getHttpServer())
          .delete(`/cms/${path}/${id}?version=3`)
          .expect(204);

        expect(cmsService[method]).toHaveBeenCalledWith(id, 3);
      },
    );
  });
});
