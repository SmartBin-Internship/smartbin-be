import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CmsService } from './cms.service';
import { CmsContent, CmsPublishPage } from './entities/cms-content.entity';
import { CmsFaq } from './entities/cms-faq.entity';
import { CmsProduct, CmsProductStatus } from './entities/cms-product.entity';
import { PublicProductSort } from './dto/query-public-products.dto';
import { MinioService } from '../media/minio.service';

describe('CmsService', () => {
  let service: CmsService;

  const productQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const repoStub = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    create: jest.fn((dto: unknown) => dto),
    save: jest.fn((entity: unknown) => Promise.resolve(entity)),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn(),
  });

  const contentRepo = repoStub();
  const productRepo = {
    ...repoStub(),
    createQueryBuilder: jest.fn().mockReturnValue(productQueryBuilder),
  };
  const faqRepo = repoStub();
  const minioService = {
    exists: jest.fn(),
    remove: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CmsService,
        { provide: getRepositoryToken(CmsContent), useValue: contentRepo },
        { provide: getRepositoryToken(CmsProduct), useValue: productRepo },
        { provide: getRepositoryToken(CmsFaq), useValue: faqRepo },
        { provide: MinioService, useValue: minioService },
      ],
    }).compile();

    service = module.get(CmsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    contentRepo.find.mockResolvedValue([]);
    productRepo.find.mockResolvedValue([]);
    faqRepo.find.mockResolvedValue([]);
  });

  describe('findPublishedContent', () => {
    it('filters by page and published status', async () => {
      contentRepo.find.mockResolvedValue([]);
      await service.findPublishedContent(CmsPublishPage.ABOUT);
      expect(contentRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { page: CmsPublishPage.ABOUT, status: 'published' },
        }),
      );
    });
  });

  describe('findPublishedProducts', () => {
    it('restricts to published and sorts oldest ascending', async () => {
      productQueryBuilder.getMany.mockResolvedValue([]);
      await service.findPublishedProducts({ sort: PublicProductSort.OLDEST });
      expect(productQueryBuilder.where).toHaveBeenCalledWith(
        'product.status = :status',
        { status: CmsProductStatus.PUBLISHED },
      );
      expect(productQueryBuilder.orderBy).toHaveBeenCalledWith(
        'product.releaseDate',
        'ASC',
        'NULLS LAST',
      );
    });

    it('applies capacity and search filters and defaults to newest', async () => {
      productQueryBuilder.getMany.mockResolvedValue([]);
      await service.findPublishedProducts({
        capacity: 'large' as never,
        search: '  eco  ',
      });
      expect(productQueryBuilder.andWhere).toHaveBeenCalledWith(
        'product.capacity = :capacity',
        { capacity: 'large' },
      );
      expect(productQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('ILIKE'),
        { search: '%eco%' },
      );
      expect(productQueryBuilder.orderBy).toHaveBeenCalledWith(
        'product.releaseDate',
        'DESC',
        'NULLS LAST',
      );
    });

    it('ignores a whitespace-only search term', async () => {
      productQueryBuilder.getMany.mockResolvedValue([]);
      await service.findPublishedProducts({ search: '   ' });
      expect(productQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('ILIKE'),
        expect.anything(),
      );
    });
  });

  describe('findPublishedProduct', () => {
    it('throws NotFound when unpublished or missing', async () => {
      productRepo.findOne.mockResolvedValue(null);
      await expect(service.findPublishedProduct('x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('returns the product when published', async () => {
      productRepo.findOne.mockResolvedValue({ id: 'p1' });
      await expect(service.findPublishedProduct('p1')).resolves.toEqual({
        id: 'p1',
      });
    });
  });

  describe('findPublishedFaqs', () => {
    it('orders by order then createdAt', async () => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({});
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { order: 'ASC', createdAt: 'ASC' },
        }),
      );
    });

    it('narrows by category when provided', async () => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({ category: 'billing' as never });
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ category: 'billing' }),
        }),
      );
    });
  });

  describe('isMediaKeyReferenced', () => {
    it('is false when nothing references the key', async () => {
      contentRepo.find.mockResolvedValue([
        { image: null, imageUrl: null, fields: null },
      ]);
      productRepo.find.mockResolvedValue([{ images: ['other.png'] }]);

      await expect(service.isMediaKeyReferenced('uuid.png')).resolves.toBe(
        false,
      );
    });

    it('is true when a product image references the key', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.find.mockResolvedValue([
        { images: ['https://cdn.example.com/uuid.png'] },
      ]);

      await expect(service.isMediaKeyReferenced('uuid.png')).resolves.toBe(
        true,
      );
    });

    it('is true when a content record references the key via image/imageUrl', async () => {
      contentRepo.find.mockResolvedValue([
        {
          image: null,
          imageUrl: 'https://cdn.example.com/uuid.png',
          fields: null,
        },
      ]);
      productRepo.find.mockResolvedValue([]);

      await expect(service.isMediaKeyReferenced('uuid.png')).resolves.toBe(
        true,
      );
    });

    it('is true when a content record references the key inside its fields map', async () => {
      contentRepo.find.mockResolvedValue([
        {
          image: null,
          imageUrl: null,
          fields: { slides: 'media:other.png|media:uuid.png' },
        },
      ]);
      productRepo.find.mockResolvedValue([]);

      await expect(service.isMediaKeyReferenced('uuid.png')).resolves.toBe(
        true,
      );
    });
  });

  describe('isProductIdReferenced', () => {
    it('is false when no content fields hold the product id', async () => {
      contentRepo.find.mockResolvedValue([
        { fields: { slides: 'media:other.png' } },
      ]);

      await expect(
        service.isProductIdReferenced('11111111-1111-1111-1111-111111111111'),
      ).resolves.toBe(false);
    });

    it('is true when a content record features the product id in its fields', async () => {
      contentRepo.find.mockResolvedValue([
        {
          fields: {
            picks: '11111111-1111-1111-1111-111111111111|22222222-2222-2222-2222-222222222222',
          },
        },
      ]);

      await expect(
        service.isProductIdReferenced('11111111-1111-1111-1111-111111111111'),
      ).resolves.toBe(true);
    });
  });

  describe('deleteMediaObject', () => {
    it('rejects and does not call removeFn when the key is still referenced', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.find.mockResolvedValue([
        { images: ['https://cdn.example.com/uuid.png'] },
      ]);
      const removeFn = jest.fn().mockResolvedValue(undefined);

      await expect(
        service.deleteMediaObject('uuid.png', removeFn),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(removeFn).not.toHaveBeenCalled();
    });

    it('calls removeFn when nothing references the key', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.find.mockResolvedValue([]);
      const removeFn = jest.fn().mockResolvedValue(undefined);

      await service.deleteMediaObject('uuid.png', removeFn);
      expect(removeFn).toHaveBeenCalledTimes(1);
    });

    it('serializes with a concurrent content write referencing the same key: whichever locks first wins', async () => {
      // The write locks first, sees the key exists, and saves the reference;
      // the delete — released only after that write commits — must then see
      // the (now real) reference and reject instead of deleting.
      contentRepo.find.mockResolvedValue([]);
      productRepo.find.mockResolvedValue([]);
      minioService.exists.mockResolvedValue(true);

      let resolveWrite!: () => void;
      const writeGate = new Promise<void>((resolve) => {
        resolveWrite = resolve;
      });
      contentRepo.save.mockImplementation(async (entity: unknown) => {
        await writeGate;
        contentRepo.find.mockResolvedValue([
          { image: null, imageUrl: null, fields: { hero: 'media:uuid.png' } },
        ]);
        return entity;
      });

      const writePromise = service.createContent({
        image: 'media:uuid.png',
      } as never);
      const removeFn = jest.fn().mockResolvedValue(undefined);
      const deletePromise = service.deleteMediaObject('uuid.png', removeFn);

      resolveWrite();
      await writePromise;
      await expect(deletePromise).rejects.toBeInstanceOf(ConflictException);
      expect(removeFn).not.toHaveBeenCalled();
    });
  });

  describe('createContent / updateContent reference validation', () => {
    it('rejects a create when the referenced media key no longer exists', async () => {
      minioService.exists.mockResolvedValue(false);

      await expect(
        service.createContent({ image: 'media:missing.png' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(contentRepo.save).not.toHaveBeenCalled();
    });

    it('creates when the referenced media key exists', async () => {
      minioService.exists.mockResolvedValue(true);

      await service.createContent({ image: 'media:uuid.png' } as never);
      expect(contentRepo.save).toHaveBeenCalled();
    });

    it('rejects an update when a fields entry references a product/FAQ id that no longer exists', async () => {
      productRepo.find.mockResolvedValue([{ id: 'aaaaaaaa-1111-1111-1111-111111111111' }]);
      faqRepo.find.mockResolvedValue([]);

      await expect(
        service.updateContent('content-1', {
          fields: { picks: '11111111-1111-1111-1111-111111111111' },
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(contentRepo.update).not.toHaveBeenCalled();
    });

    it('updates when every referenced product/FAQ id still exists', async () => {
      productRepo.find.mockResolvedValue([
        { id: '11111111-1111-1111-1111-111111111111' },
      ]);
      faqRepo.find.mockResolvedValue([]);
      contentRepo.update.mockResolvedValue({ affected: 1 });
      contentRepo.findOne.mockResolvedValue({ id: 'content-1' });

      await service.updateContent('content-1', {
        fields: { picks: '11111111-1111-1111-1111-111111111111' },
      } as never);
      expect(contentRepo.update).toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // Admin CRUD — exercised generically across the three resources
  // ---------------------------------------------------------------------------

  const resources = [
    { repo: contentRepo, suffix: 'Content' as const, listName: 'listContent' },
    { repo: productRepo, suffix: 'Product' as const, listName: 'listProducts' },
    { repo: faqRepo, suffix: 'Faq' as const, listName: 'listFaqs' },
  ];

  for (const { repo, suffix, listName } of resources) {
    describe(`${suffix} CRUD`, () => {
      it(`${listName}() reads the whole table`, async () => {
        repo.find.mockResolvedValue([{ id: '1' }]);
        const list = service[listName] as () => Promise<unknown[]>;
        await expect(list.call(service)).resolves.toEqual([{ id: '1' }]);
      });

      it(`get${suffix}() returns the record when found`, async () => {
        repo.findOne.mockResolvedValue({ id: '1' });
        const get = service[`get${suffix}`] as (id: string) => Promise<unknown>;
        await expect(get.call(service, '1')).resolves.toEqual({ id: '1' });
      });

      it(`get${suffix}() throws NotFound when missing`, async () => {
        repo.findOne.mockResolvedValue(null);
        const get = service[`get${suffix}`] as (id: string) => Promise<unknown>;
        await expect(get.call(service, 'x')).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it(`create${suffix}() persists a new record`, async () => {
        const dto = { title: 'a' };
        const create = service[`create${suffix}`] as (
          d: unknown,
        ) => Promise<unknown>;
        await create.call(service, dto);
        expect(repo.create).toHaveBeenCalledWith(dto);
        expect(repo.save).toHaveBeenCalled();
      });

      it(`update${suffix}() writes only the submitted fields and returns the fresh row`, async () => {
        repo.update.mockResolvedValue({ affected: 1 });
        // The row as it stands in the DB after the targeted UPDATE.
        repo.findOne.mockResolvedValue({
          id: '1',
          title: 'new',
          status: 'published',
        });
        const update = service[`update${suffix}`] as (
          id: string,
          d: unknown,
        ) => Promise<unknown>;

        const result = await update.call(service, '1', {
          title: 'new',
          extra: undefined,
        });

        // Only defined fields reach the DB — no full-entity round-trip.
        expect(repo.update).toHaveBeenCalledWith('1', { title: 'new' });
        expect(repo.save).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: '1', title: 'new' });
      });

      it(`update${suffix}() throws NotFound when no row was updated`, async () => {
        repo.update.mockResolvedValue({ affected: 0 });
        const update = service[`update${suffix}`] as (
          id: string,
          d: unknown,
        ) => Promise<unknown>;
        await expect(
          update.call(service, 'x', { title: 'new' }),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(repo.findOne).not.toHaveBeenCalled();
      });

      it(`update${suffix}() does not revive a status a concurrent request changed`, async () => {
        // The edit loaded the record while it was published; meanwhile another
        // request unpublished it. The title-only PATCH must not touch status.
        repo.update.mockResolvedValue({ affected: 1 });
        repo.findOne.mockResolvedValue({
          id: '1',
          title: 'renamed',
          status: 'unpublished',
        });
        const update = service[`update${suffix}`] as (
          id: string,
          d: unknown,
        ) => Promise<unknown>;

        const result = (await update.call(service, '1', {
          title: 'renamed',
        })) as { status: string };

        expect(repo.update).toHaveBeenCalledWith('1', { title: 'renamed' });
        expect(
          (repo.update.mock.calls[0][1] as Record<string, unknown>).status,
        ).toBeUndefined();
        expect(result.status).toBe('unpublished');
      });

      it(`update${suffix}() with an empty body skips the write and returns the row`, async () => {
        repo.findOne.mockResolvedValue({ id: '1', title: 'unchanged' });
        const update = service[`update${suffix}`] as (
          id: string,
          d: unknown,
        ) => Promise<unknown>;

        const result = await update.call(service, '1', {});

        expect(repo.update).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: '1', title: 'unchanged' });
      });

      it(`remove${suffix}() throws NotFound when nothing was deleted`, async () => {
        repo.delete.mockResolvedValue({ affected: 0 });
        const remove = service[`remove${suffix}`];
        await expect(remove.call(service, 'x')).rejects.toBeInstanceOf(
          NotFoundException,
        );
      });

      it(`remove${suffix}() resolves when a row was deleted`, async () => {
        repo.delete.mockResolvedValue({ affected: 1 });
        const remove = service[`remove${suffix}`];
        await expect(remove.call(service, '1')).resolves.toBeUndefined();
      });
    });
  }

  describe('removeProduct reference check', () => {
    it('rejects without deleting when content still features the product', async () => {
      contentRepo.find.mockResolvedValue([
        { fields: { picks: '11111111-1111-1111-1111-111111111111' } },
      ]);

      await expect(
        service.removeProduct('11111111-1111-1111-1111-111111111111'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(productRepo.delete).not.toHaveBeenCalled();
    });

    it('deletes when nothing references the product', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.delete.mockResolvedValue({ affected: 1 });

      await service.removeProduct('11111111-1111-1111-1111-111111111111');
      expect(productRepo.delete).toHaveBeenCalledWith(
        '11111111-1111-1111-1111-111111111111',
      );
    });
  });
});
