import { Test, TestingModule } from '@nestjs/testing';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';
import { CmsService } from '../cms/cms.service';
import { CmsLocale } from '../cms/cms-locale';

describe('PublicController', () => {
  let controller: PublicController;
  const cmsService = {
    findPublishedProducts: jest.fn(),
    findPublishedProduct: jest.fn(),
    findPublishedFaqs: jest.fn(),
    findPublishedContent: jest.fn(),
  };
  const publicService = { getBins: jest.fn(), getStats: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PublicController],
      providers: [
        { provide: CmsService, useValue: cmsService },
        { provide: PublicService, useValue: publicService },
      ],
    }).compile();
    controller = module.get(PublicController);
  });

  afterEach(() => jest.clearAllMocks());

  it('getProducts() passes the query through to the CMS service', () => {
    const query = { capacity: 'large' } as never;
    cmsService.findPublishedProducts.mockReturnValue(['p']);
    expect(controller.getProducts(query)).toEqual(['p']);
    expect(cmsService.findPublishedProducts).toHaveBeenCalledWith(query);
  });

  it('getProduct() looks up a single published product by id and language', () => {
    cmsService.findPublishedProduct.mockReturnValue({ id: 'p1' });
    expect(controller.getProduct('p1', { lang: CmsLocale.KM })).toEqual({
      id: 'p1',
    });
    expect(cmsService.findPublishedProduct).toHaveBeenCalledWith(
      'p1',
      CmsLocale.KM,
    );
  });

  it('getProduct() leaves the language unset when ?lang is omitted', () => {
    void controller.getProduct('p1', {});
    expect(cmsService.findPublishedProduct).toHaveBeenCalledWith(
      'p1',
      undefined,
    );
  });

  it('getFaqs() passes the query through', () => {
    const query = { page: 'home' } as never;
    cmsService.findPublishedFaqs.mockReturnValue(['f']);
    expect(controller.getFaqs(query)).toEqual(['f']);
    expect(cmsService.findPublishedFaqs).toHaveBeenCalledWith(query);
  });

  it('getContent() forwards the page name and language', () => {
    cmsService.findPublishedContent.mockReturnValue(['c']);
    expect(
      controller.getContent({ page: 'about', lang: CmsLocale.ZH } as never),
    ).toEqual(['c']);
    expect(cmsService.findPublishedContent).toHaveBeenCalledWith(
      'about',
      CmsLocale.ZH,
    );
  });

  it('getBins() delegates to the public service', () => {
    publicService.getBins.mockResolvedValue([]);
    void controller.getBins();
    expect(publicService.getBins).toHaveBeenCalled();
  });

  it('getStats() delegates to the public service and takes no arguments', () => {
    publicService.getStats.mockResolvedValue({});
    void controller.getStats();
    expect(publicService.getStats).toHaveBeenCalledWith();
  });
});
