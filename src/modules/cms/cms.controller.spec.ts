import { Test, TestingModule } from '@nestjs/testing';
import { CmsController } from './cms.controller';
import { CmsService } from './cms.service';

describe('CmsController', () => {
  let controller: CmsController;
  const cmsService = {
    listContent: jest.fn(),
    getContent: jest.fn(),
    createContent: jest.fn(),
    updateContent: jest.fn(),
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

  it.each([
    ['listContent', () => controller.listContent(), []],
    ['getContent', () => controller.getContent(id), [id]],
    ['createContent', () => controller.createContent(dto), [dto]],
    ['updateContent', () => controller.updateContent(id, dto), [id, dto]],
    ['removeContent', () => controller.removeContent(id), [id]],
    ['listProducts', () => controller.listProducts(), []],
    ['getProduct', () => controller.getProduct(id), [id]],
    ['createProduct', () => controller.createProduct(dto), [dto]],
    ['updateProduct', () => controller.updateProduct(id, dto), [id, dto]],
    ['removeProduct', () => controller.removeProduct(id), [id]],
    ['listFaqs', () => controller.listFaqs(), []],
    ['getFaq', () => controller.getFaq(id), [id]],
    ['createFaq', () => controller.createFaq(dto), [dto]],
    ['updateFaq', () => controller.updateFaq(id, dto), [id, dto]],
    ['removeFaq', () => controller.removeFaq(id), [id]],
  ] as [keyof typeof cmsService, () => unknown, unknown[]][])(
    '%s() delegates to the service with the same arguments',
    (method, call, args) => {
      cmsService[method].mockReturnValue('result');
      expect(call()).toBe('result');
      expect(cmsService[method]).toHaveBeenCalledWith(...args);
    },
  );
});
