import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, QueryFailedError } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CmsService } from './cms.service';
import { CmsContent, CmsPublishPage } from './entities/cms-content.entity';
import { CmsFaq, CmsFaqStatus, CmsFaqType } from './entities/cms-faq.entity';
import { CmsProduct, CmsProductStatus } from './entities/cms-product.entity';
import { PublicProductSort } from './dto/query-public-products.dto';
import { LegacyCmsFaqCategory } from './dto/query-public-faqs.dto';
import { MinioService } from '../media/minio.service';
import { CmsLocale } from './cms-locale';
import { CmsTranslatorService } from './cms-translator.service';

const PUBLIC_URL = 'https://cdn.example.com';

/**
 * Drains pending microtasks so a write started just before has run its async
 * pre-lock work (`withTranslations`) and holds its lock — letting a race test
 * pick which side locks first.
 */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Stands in for `dataSource.transaction`, implementing the same per-key
 * mutex chain the real Postgres `pg_advisory_xact_lock` calls provide in
 * production — keyed off the lock statement's bound parameter — so tests can
 * exercise CmsService's lock-ordering logic (and the "whichever acquires
 * first wins" race) without a real database.
 */
function createMockDataSource(getRepository: jest.Mock = jest.fn()) {
  const chains = new Map<string, Promise<void>>();
  /** Whether the work inside the most recent transaction threw — i.e. whether a real DB would have rolled back. */
  const rolledBack: boolean[] = [];

  const transaction = jest.fn(async (work: (manager: unknown) => unknown) => {
    const releases: Array<() => void> = [];
    const manager = {
      query: async (_sql: string, params: unknown[]) => {
        const key = params[0] as string;
        const previous = chains.get(key) ?? Promise.resolve();
        let release!: () => void;
        const next = new Promise<void>((resolve) => {
          release = resolve;
        });
        chains.set(
          key,
          previous.then(() => next),
        );
        releases.push(release);
        await previous;
      },
      getRepository,
    };

    try {
      const result = await work(manager);
      rolledBack.push(false);
      return result;
    } catch (error) {
      rolledBack.push(true);
      throw error;
    } finally {
      releases.forEach((release) => release());
    }
  });

  return { transaction, rolledBack, getRepository };
}

/** Chainable stand-in for the `createQueryBuilder().update()...execute()` compare-and-swap. */
function createUpdateQueryBuilder() {
  return {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };
}

describe('CmsService', () => {
  let service: CmsService;

  const productQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addOrderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const repoStub = () => {
    const updateQueryBuilder = createUpdateQueryBuilder();
    return {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      create: jest.fn((dto: unknown) => dto),
      save: jest.fn((entity: unknown) => Promise.resolve(entity)),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      exists: jest.fn().mockResolvedValue(true),
      updateQueryBuilder,
      createQueryBuilder: jest.fn(() => updateQueryBuilder),
    };
  };

  const contentRepo = repoStub();
  const productRepoBase = repoStub();
  const productRepo = {
    ...productRepoBase,
    // The public-product query passes an alias; the versioned-update
    // compare-and-swap calls it bare.
    createQueryBuilder: jest.fn((alias?: string) =>
      alias ? productQueryBuilder : productRepoBase.updateQueryBuilder,
    ),
  };
  const faqRepo = repoStub();
  const minioService = {
    exists: jest.fn(),
    remove: jest.fn(),
    keyFromUrl: jest.fn((url: string) =>
      url.startsWith(`${PUBLIC_URL}/`)
        ? url.slice(PUBLIC_URL.length + 1)
        : null,
    ),
    urlFromKey: jest.fn((key: string) => `${PUBLIC_URL}/${key}`),
  };
  // Disabled, so writes keep the admin's payload as-is and never hit the API.
  const translator = {
    enabled: false,
    translateContent: jest.fn(),
    translateProduct: jest.fn(),
    translateFaq: jest.fn(),
  };
  let dataSource: ReturnType<typeof createMockDataSource>;

  beforeEach(async () => {
    // `batchUpdateContent` writes through `manager.getRepository(CmsContent)`
    // so every statement shares the transaction.
    dataSource = createMockDataSource(jest.fn(() => contentRepo));
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CmsService,
        { provide: getRepositoryToken(CmsContent), useValue: contentRepo },
        { provide: getRepositoryToken(CmsProduct), useValue: productRepo },
        { provide: getRepositoryToken(CmsFaq), useValue: faqRepo },
        { provide: MinioService, useValue: minioService },
        { provide: DataSource, useValue: dataSource },
        { provide: CmsTranslatorService, useValue: translator },
      ],
    }).compile();

    service = module.get(CmsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    contentRepo.find.mockResolvedValue([]);
    productRepo.find.mockResolvedValue([]);
    faqRepo.find.mockResolvedValue([]);
    // `clearAllMocks` drops recorded calls but keeps implementations, so a
    // test that made an update miss or a row vanish would leak into the next.
    for (const repo of [contentRepo, productRepoBase, faqRepo]) {
      repo.exists.mockResolvedValue(true);
      repo.update.mockResolvedValue({ affected: 1 });
      repo.delete.mockResolvedValue({ affected: 1 });
      repo.updateQueryBuilder.execute.mockResolvedValue({ affected: 1 });
      repo.updateQueryBuilder.update.mockReturnThis();
      repo.updateQueryBuilder.set.mockReturnThis();
      repo.updateQueryBuilder.where.mockReturnThis();
      repo.updateQueryBuilder.andWhere.mockReturnThis();
    }
    minioService.keyFromUrl.mockImplementation((url: string) =>
      url.startsWith(`${PUBLIC_URL}/`)
        ? url.slice(PUBLIC_URL.length + 1)
        : null,
    );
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

    // The public website can't call the Super Admin-only `GET /media`, so a
    // bare `media:<key>` token would reach it as an unrenderable image src.
    it('resolves media tokens in image, imageUrl and fields to public URLs', async () => {
      contentRepo.find.mockResolvedValue([
        {
          image: 'media:hero-a.png',
          imageUrl: 'media:hero-a.png',
          fields: {
            title: 'Cleaner, smarter flows.',
            slides: 'media:hero-a.png|media:hero-b.png',
          },
        },
      ]);

      const [content] = await service.findPublishedContent(CmsPublishPage.HOME);

      expect(content.image).toBe(`${PUBLIC_URL}/hero-a.png`);
      expect(content.imageUrl).toBe(`${PUBLIC_URL}/hero-a.png`);
      expect(content.fields).toEqual({
        title: 'Cleaner, smarter flows.',
        slides: `${PUBLIC_URL}/hero-a.png|${PUBLIC_URL}/hero-b.png`,
      });
    });

    it('leaves plain URLs, null media slots and field-less records untouched', async () => {
      contentRepo.find.mockResolvedValue([
        {
          image: `${PUBLIC_URL}/legacy.png`,
          imageUrl: null,
          fields: null,
        },
      ]);

      const [content] = await service.findPublishedContent(CmsPublishPage.HOME);

      expect(content.image).toBe(`${PUBLIC_URL}/legacy.png`);
      expect(content.imageUrl).toBeNull();
      expect(content.fields).toBeNull();
    });

    it('serves the requested language and still resolves shared media', async () => {
      contentRepo.find.mockResolvedValue([
        {
          heading: 'Get in Touch',
          fields: { title: 'Get in Touch', image: 'media:hero.png' },
          translations: {
            km: { heading: 'ទំនាក់ទំនង', fields: { title: 'ទំនាក់ទំនង' } },
          },
        },
      ]);

      const [content] = await service.findPublishedContent(
        CmsPublishPage.CONTACT,
        CmsLocale.KM,
      );

      expect(content.heading).toBe('ទំនាក់ទំនង');
      expect(content.fields).toEqual({
        title: 'ទំនាក់ទំនង',
        image: `${PUBLIC_URL}/hero.png`,
      });
      expect(content).not.toHaveProperty('translations');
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

    it('also searches the translated name/tagline when a language is set', async () => {
      productQueryBuilder.getMany.mockResolvedValue([]);
      await service.findPublishedProducts({
        search: 'ធុង',
        lang: CmsLocale.KM,
      });
      expect(productQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining("product.translations -> :lang ->> 'name'"),
        { search: '%ធុង%', lang: CmsLocale.KM },
      );
    });

    it('searches English only for lang=en', async () => {
      productQueryBuilder.getMany.mockResolvedValue([]);
      await service.findPublishedProducts({
        search: 'pro',
        lang: CmsLocale.EN,
      });
      expect(productQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(product.name ILIKE :search OR product.tagline ILIKE :search)',
        { search: '%pro%' },
      );
    });

    it('returns each product in the requested language', async () => {
      productQueryBuilder.getMany.mockResolvedValue([
        {
          id: 'p1',
          name: 'SmartBin Pro',
          features: [],
          benefits: [],
          applications: [],
          specifications: [],
          translations: { zh: { name: '智能垃圾桶 Pro' } },
        },
      ]);
      const [product] = await service.findPublishedProducts({
        lang: CmsLocale.ZH,
      });
      expect(product.name).toBe('智能垃圾桶 Pro');
      expect(product).not.toHaveProperty('translations');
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

    it('returns the product in the requested language', async () => {
      productRepo.findOne.mockResolvedValue({
        id: 'p1',
        tagline: 'AI-guided',
        features: [],
        benefits: [],
        applications: [],
        specifications: [],
        translations: { km: { tagline: 'ដោយ AI' } },
      });
      const product = await service.findPublishedProduct('p1', CmsLocale.KM);
      expect(product.tagline).toBe('ដោយ AI');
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

    it('narrows by type when provided', async () => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({ type: 'support' as never });
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ type: 'support' }),
        }),
      );
    });

    /*
     * A cached public bundle keeps sending the retired `category` after this
     * deploys — see `LegacyCmsFaqCategory`. Each of these three asserts the
     * legacy filter still selects the same rows it did before the migration.
     */
    it.each([
      [LegacyCmsFaqCategory.GENERAL, CmsFaqType.GENERAL],
      [LegacyCmsFaqCategory.SMARTBIN_USAGE, CmsFaqType.PRODUCTS],
      // Both retired topics collapsed into `support` in the migration.
      [LegacyCmsFaqCategory.BILLING, CmsFaqType.SUPPORT],
      [LegacyCmsFaqCategory.TROUBLESHOOTING, CmsFaqType.SUPPORT],
    ])('maps the legacy %s filter onto %s', async (category, type) => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({ category });
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ type }),
        }),
      );
    });

    // A client mid-upgrade can send both; the current field is the one it means.
    it('prefers type over a legacy category sent alongside it', async () => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({
        type: CmsFaqType.MONITORING,
        category: LegacyCmsFaqCategory.GENERAL,
      });
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ type: CmsFaqType.MONITORING }),
        }),
      );
    });

    it('returns FAQs in the requested language', async () => {
      faqRepo.find.mockResolvedValue([
        {
          question: 'What is a Smart Bin?',
          answer: 'A connected bin.',
          translations: { zh: { question: '什么是 Smart Bin？' } },
        },
      ]);
      const [faq] = await service.findPublishedFaqs({ lang: CmsLocale.ZH });
      expect(faq.question).toBe('什么是 Smart Bin？');
      expect(faq.answer).toBe('A connected bin.');
    });

    it('does not narrow at all when neither field is sent', async () => {
      faqRepo.find.mockResolvedValue([]);
      await service.findPublishedFaqs({});
      expect(faqRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { status: CmsFaqStatus.PUBLISHED },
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

  describe('isRecordIdReferenced', () => {
    it('is false when no content fields hold the record id', async () => {
      contentRepo.find.mockResolvedValue([
        { fields: { slides: 'media:other.png' } },
      ]);

      await expect(
        service.isRecordIdReferenced('11111111-1111-1111-1111-111111111111'),
      ).resolves.toBe(false);
    });

    it('is true when a content record features the id (product or FAQ) in its fields', async () => {
      contentRepo.find.mockResolvedValue([
        {
          fields: {
            picks:
              '11111111-1111-1111-1111-111111111111|22222222-2222-2222-2222-222222222222',
          },
        },
      ]);

      await expect(
        service.isRecordIdReferenced('11111111-1111-1111-1111-111111111111'),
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
      await settle();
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

    it('rejects a create referencing a full media URL whose key no longer exists', async () => {
      minioService.exists.mockResolvedValue(false);

      await expect(
        service.createContent({
          image: `${PUBLIC_URL}/missing.png`,
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(minioService.exists).toHaveBeenCalledWith('missing.png');
      expect(contentRepo.save).not.toHaveBeenCalled();
    });

    it('creates when image/imageUrl are full media URLs whose keys exist', async () => {
      minioService.exists.mockResolvedValue(true);

      await service.createContent({
        image: `${PUBLIC_URL}/hero.png`,
        imageUrl: `${PUBLIC_URL}/thumb.png`,
      } as never);

      expect(minioService.exists).toHaveBeenCalledWith('hero.png');
      expect(minioService.exists).toHaveBeenCalledWith('thumb.png');
      expect(contentRepo.save).toHaveBeenCalled();
    });

    it('rejects an update when a fields entry references a product/FAQ id that no longer exists', async () => {
      productRepo.find.mockResolvedValue([
        { id: 'aaaaaaaa-1111-1111-1111-111111111111' },
      ]);
      faqRepo.find.mockResolvedValue([]);

      await expect(
        service.updateContent('content-1', {
          version: 1,
          fields: { picks: '11111111-1111-1111-1111-111111111111' },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(contentRepo.updateQueryBuilder.execute).not.toHaveBeenCalled();
    });

    it('updates when every referenced product/FAQ id still exists', async () => {
      productRepo.find.mockResolvedValue([
        { id: '11111111-1111-1111-1111-111111111111' },
      ]);
      faqRepo.find.mockResolvedValue([]);
      contentRepo.updateQueryBuilder.execute.mockResolvedValue({ affected: 1 });
      contentRepo.findOne.mockResolvedValue({ id: 'content-1' });

      await service.updateContent('content-1', {
        version: 1,
        fields: { picks: '11111111-1111-1111-1111-111111111111' },
      });
      expect(contentRepo.updateQueryBuilder.execute).toHaveBeenCalled();
    });
  });

  // The database is the only place the "two admins create the same section at
  // once" race can be decided — both clients pass their own pre-save check
  // before either request is sent — so the service has to turn the constraint's
  // rejection into an answer the loser can act on. See the
  // `UQ_cms_contents_page_section` constraint and `rejectDuplicateSection`.
  describe('page/section uniqueness', () => {
    /** What Postgres raises when a second row takes an occupied `(page, section)`. */
    const duplicateSectionError = (withConstraintName = true) =>
      new QueryFailedError(
        'INSERT INTO "cms_contents" ...',
        [],
        Object.assign(
          new Error(
            'duplicate key value violates unique constraint "UQ_cms_contents_page_section"',
          ),
          {
            code: '23505',
            ...(withConstraintName
              ? { constraint: 'UQ_cms_contents_page_section' }
              : {}),
          },
        ),
      );

    const createDto = {
      page: CmsPublishPage.HOME,
      section: 'hero',
    } as never;

    it('rejects a duplicate create with a conflict naming the page and section', async () => {
      contentRepo.save.mockRejectedValueOnce(duplicateSectionError());

      const rejection = service.createContent(createDto);
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toThrow(
        "The 'home' page already has a 'hero' section",
      );
    });

    it('still maps the violation when the driver omits the constraint name', async () => {
      contentRepo.save.mockRejectedValueOnce(duplicateSectionError(false));

      await expect(service.createContent(createDto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('leaves an unrelated query failure alone', async () => {
      const otherFailure = new QueryFailedError(
        'INSERT INTO "cms_contents" ...',
        [],
        Object.assign(new Error('value too long for type character varying'), {
          code: '22001',
        }),
      );
      contentRepo.save.mockRejectedValueOnce(otherFailure);

      await expect(service.createContent(createDto)).rejects.toBe(otherFailure);
    });

    it('rejects an update that moves a record onto an occupied section', async () => {
      contentRepo.updateQueryBuilder.execute.mockRejectedValueOnce(
        duplicateSectionError(),
      );

      await expect(
        service.updateContent('content-1', { version: 1, section: 'hero' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rolls the whole batch back when one create duplicates a section', async () => {
      contentRepo.save.mockRejectedValueOnce(duplicateSectionError());

      await expect(
        service.batchUpdateContent({
          creates: [createDto],
          items: [{ id: 'section-faq', version: 7 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      // Nothing from this save survives: the duplicate is rejected and the
      // sections written before it in the same transaction go back with it.
      expect(contentRepo.updateQueryBuilder.execute).not.toHaveBeenCalled();
      expect(dataSource.rolledBack).toEqual([true]);
    });
  });

  // ---------------------------------------------------------------------------
  // Admin CRUD — exercised generically across the three resources
  // ---------------------------------------------------------------------------

  // Every delete carries the `version` precondition (see
  // `applyVersionedDelete`), so they all take the same extra argument.
  const resources = [
    {
      repo: contentRepo,
      suffix: 'Content' as const,
      listName: 'listContent',
      deleteArgs: [4] as unknown[],
    },
    {
      repo: productRepo,
      suffix: 'Product' as const,
      listName: 'listProducts',
      deleteArgs: [4] as unknown[],
    },
    {
      repo: faqRepo,
      suffix: 'Faq' as const,
      listName: 'listFaqs',
      deleteArgs: [4] as unknown[],
    },
  ];

  for (const { repo, suffix, listName, deleteArgs } of resources) {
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

      it(`remove${suffix}() throws NotFound when the row is already gone`, async () => {
        repo.delete.mockResolvedValue({ affected: 0 });
        repo.exists.mockResolvedValue(false);
        const remove = service[`remove${suffix}`];
        await expect(
          remove.call(service, 'x', ...deleteArgs),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it(`remove${suffix}() resolves when a row was deleted`, async () => {
        repo.delete.mockResolvedValue({ affected: 1 });
        const remove = service[`remove${suffix}`];
        await expect(
          remove.call(service, '1', ...deleteArgs),
        ).resolves.toBeUndefined();
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Optimistic concurrency — every admin write carries a `version`
  // ---------------------------------------------------------------------------

  const versionedResources = [
    {
      name: 'Content' as const,
      repo: contentRepo,
      update: (id: string, dto: unknown) =>
        service.updateContent(id, dto as never),
    },
    {
      name: 'Product' as const,
      repo: productRepoBase,
      update: (id: string, dto: unknown) =>
        service.updateProduct(id, dto as never),
    },
    {
      name: 'Faq' as const,
      repo: faqRepo,
      update: (id: string, dto: unknown) => service.updateFaq(id, dto as never),
    },
  ];

  for (const { name, repo, update } of versionedResources) {
    describe(`update${name}() optimistic concurrency`, () => {
      it('writes only the submitted fields, scoped to the expected version, and bumps it', async () => {
        repo.updateQueryBuilder.execute.mockResolvedValue({ affected: 1 });
        repo.findOne.mockResolvedValue({
          id: '1',
          title: 'new',
          status: 'published',
          version: 4,
        });

        const result = await update('1', {
          version: 3,
          title: 'new',
          extra: undefined,
        });

        const [assigned] = repo.updateQueryBuilder.set.mock.calls[0] as [
          Record<string, unknown>,
        ];
        // Only defined fields reach the DB — no full-entity round-trip — and
        // `version` is bumped by the statement rather than written verbatim.
        expect(Object.keys(assigned).sort()).toEqual(['title', 'version']);
        expect(assigned.title).toBe('new');
        expect(typeof assigned.version).toBe('function');
        expect(repo.updateQueryBuilder.where).toHaveBeenCalledWith('id = :id', {
          id: '1',
        });
        expect(repo.updateQueryBuilder.andWhere).toHaveBeenCalledWith(
          'version = :expectedVersion',
          { expectedVersion: 3 },
        );
        expect(repo.save).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: '1', title: 'new' });
      });

      it('throws Conflict when another write moved the version on', async () => {
        repo.updateQueryBuilder.execute.mockResolvedValue({ affected: 0 });
        repo.exists.mockResolvedValue(true);

        await expect(
          update('1', { version: 3, title: 'new' }),
        ).rejects.toBeInstanceOf(ConflictException);
      });

      it('throws NotFound when the row itself is gone', async () => {
        repo.updateQueryBuilder.execute.mockResolvedValue({ affected: 0 });
        repo.exists.mockResolvedValue(false);

        await expect(
          update('x', { version: 3, title: 'new' }),
        ).rejects.toBeInstanceOf(NotFoundException);
      });

      it('does not revive a status a concurrent request changed', async () => {
        // The edit loaded the record while it was published; meanwhile another
        // request unpublished it. The title-only PATCH must not touch status.
        repo.updateQueryBuilder.execute.mockResolvedValue({ affected: 1 });
        repo.findOne.mockResolvedValue({
          id: '1',
          title: 'renamed',
          status: 'unpublished',
          version: 4,
        });

        const result = (await update('1', {
          version: 3,
          title: 'renamed',
        })) as { status: string };

        const [assigned] = repo.updateQueryBuilder.set.mock.calls[0] as [
          Record<string, unknown>,
        ];
        expect(assigned.status).toBeUndefined();
        expect(result.status).toBe('unpublished');
      });

      it('with a version-only body checks the version without writing', async () => {
        repo.findOne.mockResolvedValue({
          id: '1',
          title: 'unchanged',
          version: 3,
        });

        const result = await update('1', { version: 3 });

        expect(repo.updateQueryBuilder.execute).not.toHaveBeenCalled();
        expect(result).toMatchObject({ id: '1', title: 'unchanged' });
      });

      it('with a version-only body still rejects a stale version', async () => {
        repo.findOne.mockResolvedValue({ id: '1', version: 5 });

        await expect(update('1', { version: 3 })).rejects.toBeInstanceOf(
          ConflictException,
        );
      });
    });
  }

  describe('updateFaq() concurrent edits', () => {
    // The case the version column was added for: the FAQ form submits
    // question, answer and category together, so without a precondition the
    // admin who saves second writes all three from what they read before the
    // first save landed — reverting it with no sign anything was lost.
    it('rejects the second admin rather than reverting the first', async () => {
      // Admin A saves an edited answer against the row they loaded (v1).
      faqRepo.updateQueryBuilder.execute.mockResolvedValueOnce({ affected: 1 });
      faqRepo.findOne.mockResolvedValueOnce({
        id: '1',
        question: 'How do I pair a bin?',
        answer: 'A rewritten answer',
        version: 2,
      });

      await service.updateFaq('1', {
        version: 1,
        question: 'How do I pair a bin?',
        answer: 'A rewritten answer',
      });

      // Admin B, who opened the same v1 row, now saves an edited question
      // carrying the answer as it was before A's save.
      faqRepo.updateQueryBuilder.execute.mockResolvedValueOnce({ affected: 0 });
      faqRepo.exists.mockResolvedValue(true);

      await expect(
        service.updateFaq('1', {
          version: 1,
          question: 'How do I pair a smart bin?',
          answer: 'The original answer',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('batchUpdateContent', () => {
    const items = [
      { id: 'section-hero', version: 3, status: 'published' },
      { id: 'section-faq', version: 7, status: 'published' },
    ];

    it('applies every item inside one transaction, through the transaction manager', async () => {
      contentRepo.updateQueryBuilder.execute.mockResolvedValue({ affected: 1 });
      contentRepo.findOne.mockResolvedValue({ id: 'section-hero', version: 4 });

      const result = await service.batchUpdateContent({ items } as never);

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      // Writes go through `manager.getRepository`, not the injected repo —
      // that is what puts them in the transaction that can roll back.
      expect(dataSource.getRepository).toHaveBeenCalledWith(CmsContent);
      expect(contentRepo.updateQueryBuilder.execute).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(2);
    });

    it('rolls the whole batch back when one section has a stale version', async () => {
      // First section updates cleanly, second one's version has moved on.
      contentRepo.updateQueryBuilder.execute
        .mockResolvedValueOnce({ affected: 1 })
        .mockResolvedValueOnce({ affected: 0 });
      contentRepo.findOne.mockResolvedValue({ id: 'section-hero', version: 4 });
      contentRepo.exists.mockResolvedValue(true);

      await expect(
        service.batchUpdateContent({ items } as never),
      ).rejects.toBeInstanceOf(ConflictException);

      // The failure propagated out of the transaction's work function, so the
      // first section's already-applied write is rolled back with it — the
      // page can never be left half-published.
      expect(dataSource.rolledBack).toEqual([true]);
    });

    it('rolls back when an item references a record that no longer exists', async () => {
      productRepo.find.mockResolvedValue([]);
      faqRepo.find.mockResolvedValue([]);

      await expect(
        service.batchUpdateContent({
          creates: [],
          items: [
            {
              id: 'section-hero',
              version: 3,
              fields: { picks: '11111111-1111-1111-1111-111111111111' },
            },
          ],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(contentRepo.updateQueryBuilder.execute).not.toHaveBeenCalled();
      expect(dataSource.rolledBack).toEqual([true]);
    });

    // A page being filled in for the first time has sections to create and
    // sections to update in the same save. Both have to ride the one
    // transaction, or the creates land (and publish) on their own.
    it('inserts new sections in the same transaction as the updates', async () => {
      contentRepo.findOne.mockResolvedValue({ id: 'section-hero', version: 4 });

      const result = await service.batchUpdateContent({
        creates: [{ section: 'overview', status: 'published' } as never],
        items,
      } as never);

      expect(dataSource.transaction).toHaveBeenCalledTimes(1);
      expect(dataSource.getRepository).toHaveBeenCalledWith(CmsContent);
      expect(contentRepo.save).toHaveBeenCalledTimes(1);
      // Creates first, then the versioned updates.
      expect(result).toHaveLength(3);
    });

    it('rolls a landed insert back when a later update has a stale version', async () => {
      contentRepo.updateQueryBuilder.execute.mockResolvedValue({ affected: 0 });
      contentRepo.exists.mockResolvedValue(true);

      await expect(
        service.batchUpdateContent({
          creates: [{ section: 'overview', status: 'published' } as never],
          items,
        } as never),
      ).rejects.toBeInstanceOf(ConflictException);

      // The insert ran before the failing update, so only the transaction can
      // undo it — this is exactly the partial publish the client's old
      // best-effort compensating delete could not reliably prevent.
      expect(contentRepo.save).toHaveBeenCalledTimes(1);
      expect(dataSource.rolledBack).toEqual([true]);
    });
  });

  describe('removeProduct', () => {
    const productId = '11111111-1111-1111-1111-111111111111';

    it('rejects without deleting when content still features the product', async () => {
      contentRepo.find.mockResolvedValue([{ fields: { picks: productId } }]);

      await expect(service.removeProduct(productId, 2)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(productRepo.delete).not.toHaveBeenCalled();
    });

    it('deletes only the row still at the version the client loaded', async () => {
      contentRepo.find.mockResolvedValue([]);

      await service.removeProduct(productId, 2);

      expect(productRepo.delete).toHaveBeenCalledWith({
        id: productId,
        version: 2,
      });
    });

    // The finding this replaces: an admin whose list predates another admin's
    // save could delete the newer record outright.
    it('rejects with a conflict when the row has moved on since it was loaded', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.delete.mockResolvedValue({ affected: 0 });
      productRepoBase.exists.mockResolvedValue(true);

      await expect(service.removeProduct(productId, 2)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('reports a row that is already gone as not found, not a conflict', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.delete.mockResolvedValue({ affected: 0 });
      productRepoBase.exists.mockResolvedValue(false);

      await expect(service.removeProduct(productId, 2)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('removeContent', () => {
    const contentId = '22222222-2222-2222-2222-222222222222';

    it('deletes only the row still at the version the client loaded', async () => {
      await service.removeContent(contentId, 5);

      expect(contentRepo.delete).toHaveBeenCalledWith({
        id: contentId,
        version: 5,
      });
    });

    it('rejects with a conflict when the row has moved on since it was loaded', async () => {
      contentRepo.delete.mockResolvedValue({ affected: 0 });
      contentRepo.exists.mockResolvedValue(true);

      await expect(service.removeContent(contentId, 5)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('reports a row that is already gone as not found, not a conflict', async () => {
      contentRepo.delete.mockResolvedValue({ affected: 0 });
      contentRepo.exists.mockResolvedValue(false);

      await expect(service.removeContent(contentId, 5)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('removeFaq reference check', () => {
    it('rejects without deleting when content still features the FAQ', async () => {
      contentRepo.find.mockResolvedValue([
        { fields: { faqPicks: '11111111-1111-1111-1111-111111111111' } },
      ]);

      await expect(
        service.removeFaq('11111111-1111-1111-1111-111111111111', 3),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(faqRepo.delete).not.toHaveBeenCalled();
    });

    it('deletes when nothing references the FAQ', async () => {
      contentRepo.find.mockResolvedValue([]);
      faqRepo.delete.mockResolvedValue({ affected: 1 });

      await service.removeFaq('11111111-1111-1111-1111-111111111111', 3);
      // Scoped to the version the admin's list was loaded at, exactly as
      // `removeContent`/`removeProduct` are — a FAQ rewritten since then is
      // left for the admin to look at rather than destroyed.
      expect(faqRepo.delete).toHaveBeenCalledWith({
        id: '11111111-1111-1111-1111-111111111111',
        version: 3,
      });
    });

    it('rejects a delete whose version the row has moved past', async () => {
      contentRepo.find.mockResolvedValue([]);
      faqRepo.delete.mockResolvedValue({ affected: 0 });
      faqRepo.exists.mockResolvedValue(true);

      await expect(
        service.removeFaq('11111111-1111-1111-1111-111111111111', 3),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('reports a FAQ that is already gone as not found, not a conflict', async () => {
      contentRepo.find.mockResolvedValue([]);
      faqRepo.delete.mockResolvedValue({ affected: 0 });
      faqRepo.exists.mockResolvedValue(false);

      await expect(
        service.removeFaq('11111111-1111-1111-1111-111111111111', 3),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('takes the shared record:<id> lock, serializing with a concurrent content write that picks the same FAQ', async () => {
      contentRepo.find.mockResolvedValue([]);
      productRepo.find.mockResolvedValue([]);
      faqRepo.find.mockResolvedValue([
        { id: '11111111-1111-1111-1111-111111111111' },
      ]);
      minioService.exists.mockResolvedValue(true);

      let resolveWrite!: () => void;
      const writeGate = new Promise<void>((resolve) => {
        resolveWrite = resolve;
      });
      contentRepo.save.mockImplementation(async (entity: unknown) => {
        await writeGate;
        contentRepo.find.mockResolvedValue([
          {
            image: null,
            imageUrl: null,
            fields: { faqPicks: '11111111-1111-1111-1111-111111111111' },
          },
        ]);
        return entity;
      });

      const writePromise = service.createContent({
        fields: { faqPicks: '11111111-1111-1111-1111-111111111111' },
      } as never);
      await settle();
      const removePromise = service.removeFaq(
        '11111111-1111-1111-1111-111111111111',
        3,
      );

      resolveWrite();
      await writePromise;
      await expect(removePromise).rejects.toBeInstanceOf(ConflictException);
      expect(faqRepo.delete).not.toHaveBeenCalled();
    });
  });

  describe('createProduct / updateProduct media reference validation', () => {
    it('rejects a create whose image URL key no longer exists in storage', async () => {
      minioService.exists.mockResolvedValue(false);

      await expect(
        service.createProduct({
          images: [`${PUBLIC_URL}/missing.png`],
        } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(minioService.exists).toHaveBeenCalledWith('missing.png');
      expect(productRepo.save).not.toHaveBeenCalled();
    });

    it('creates when every image URL key exists in storage', async () => {
      minioService.exists.mockResolvedValue(true);

      await service.createProduct({
        images: [`${PUBLIC_URL}/hero.png`],
      } as never);

      expect(minioService.exists).toHaveBeenCalledWith('hero.png');
      expect(productRepo.save).toHaveBeenCalled();
    });

    it('rejects an update whose image URL key no longer exists in storage', async () => {
      minioService.exists.mockResolvedValue(false);

      await expect(
        service.updateProduct('p1', {
          version: 1,
          images: [`${PUBLIC_URL}/missing.png`],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(productRepoBase.updateQueryBuilder.execute).not.toHaveBeenCalled();
    });

    it('takes the same media lock a content write on the same key uses, serializing the two', async () => {
      // A product save referencing the key acquires the lock first; a
      // concurrent media delete for that same key must block behind it and
      // then see the (now real) reference, rejecting instead of deleting.
      minioService.exists.mockResolvedValue(true);
      contentRepo.find.mockResolvedValue([]);

      let resolveWrite!: () => void;
      const writeGate = new Promise<void>((resolve) => {
        resolveWrite = resolve;
      });
      productRepo.save.mockImplementation(async (entity: unknown) => {
        await writeGate;
        productRepo.find.mockResolvedValue([
          { images: [`${PUBLIC_URL}/uuid.png`] },
        ]);
        return entity;
      });

      const writePromise = service.createProduct({
        images: [`${PUBLIC_URL}/uuid.png`],
      } as never);
      await settle();
      const removeFn = jest.fn().mockResolvedValue(undefined);
      const deletePromise = service.deleteMediaObject('uuid.png', removeFn);

      resolveWrite();
      await writePromise;
      await expect(deletePromise).rejects.toBeInstanceOf(ConflictException);
      expect(removeFn).not.toHaveBeenCalled();
    });
  });
});
