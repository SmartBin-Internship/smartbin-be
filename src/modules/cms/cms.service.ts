import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, ObjectLiteral, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import {
  CmsContent,
  CmsContentStatus,
  CmsPublishPage,
} from './entities/cms-content.entity';
import { CmsFaq, CmsFaqStatus } from './entities/cms-faq.entity';
import { CmsProduct, CmsProductStatus } from './entities/cms-product.entity';
import { CreateCmsContentDto } from './dto/create-cms-content.dto';
import { UpdateCmsContentDto } from './dto/update-cms-content.dto';
import { CreateCmsProductDto } from './dto/create-cms-product.dto';
import { UpdateCmsProductDto } from './dto/update-cms-product.dto';
import { CreateCmsFaqDto } from './dto/create-cms-faq.dto';
import { UpdateCmsFaqDto } from './dto/update-cms-faq.dto';
import {
  PublicProductSort,
  QueryPublicProductsDto,
} from './dto/query-public-products.dto';
import { QueryPublicFaqsDto } from './dto/query-public-faqs.dto';
import { MinioService } from '../media/minio.service';

/** A content write's `image`/`imageUrl`/`fields` — the columns that can hold a media or record reference. */
type ContentReferenceFields = Pick<
  CreateCmsContentDto,
  'image' | 'imageUrl' | 'fields'
>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_REFERENCE_PREFIX = 'media:';

@Injectable()
export class CmsService {
  constructor(
    @InjectRepository(CmsContent)
    private readonly contentRepo: Repository<CmsContent>,
    @InjectRepository(CmsProduct)
    private readonly productRepo: Repository<CmsProduct>,
    @InjectRepository(CmsFaq)
    private readonly faqRepo: Repository<CmsFaq>,
    private readonly minioService: MinioService,
    private readonly dataSource: DataSource,
  ) {}

  // ---------------------------------------------------------------------------
  // Reference locking (media delete vs. content/product write)
  // ---------------------------------------------------------------------------

  /**
   * Runs `fn` only once every one of `keys` is exclusively held, via
   * Postgres transaction-scoped advisory locks (`pg_advisory_xact_lock`) on
   * the same database every backend instance connects to. A delete's
   * referenced-by check and a content/product write's referenced-key
   * validation both acquire the same key(s) before doing their read-then-act,
   * so the two can never interleave — including across two requests routed
   * to different backend instances, which an in-process lock cannot
   * serialize. Whichever acquires the lock first commits (removes the
   * object, or writes the new reference); the other's check, blocked on the
   * same advisory lock until that transaction commits or rolls back, then
   * observes that outcome instead of a stale pre-operation snapshot.
   *
   * Keys are de-duplicated and sorted before acquisition so two callers
   * locking overlapping key sets in different orders can never deadlock each
   * other. The lock(s) release automatically when the wrapping transaction
   * ends, i.e. as soon as `fn` settles.
   *
   * An empty `keys` array (a write that references nothing) runs `fn`
   * immediately with no locking overhead.
   */
  private async withReferenceLock<T>(
    keys: string[],
    fn: () => Promise<T>,
  ): Promise<T> {
    const uniqueKeys = [...new Set(keys)].sort();
    if (uniqueKeys.length === 0) return fn();

    return this.dataSource.transaction(async (manager) => {
      for (const key of uniqueKeys) {
        // hashtextextended folds the key into a 64-bit id for the advisory
        // lock table; a collision would only ever over-serialize (block two
        // unrelated keys against each other), never under-serialize.
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
          [key],
        );
      }
      return fn();
    });
  }

  /**
   * Resolves one reference token to the bare storage key `MinioService`'s
   * `exists`/`remove` expect — either a `media:<key>` token (used inside a
   * content record's schema-driven `fields`), or a full public media URL
   * (used by content's `image`/`imageUrl` and product `images`). Returns
   * null for anything that is neither.
   */
  private mediaKeyFromReference(value: string): string | null {
    const trimmed = value.trim();
    if (trimmed.startsWith(MEDIA_REFERENCE_PREFIX)) {
      return trimmed.slice(MEDIA_REFERENCE_PREFIX.length);
    }
    return this.minioService.keyFromUrl(trimmed);
  }

  /**
   * Every media reference in a content write's `image`/`imageUrl`/`fields`
   * — `media:<key>` tokens and full public URLs alike — de-duplicated and
   * resolved down to the bare storage key.
   */
  private extractMediaKeys(dto: ContentReferenceFields): string[] {
    const keys = new Set<string>();
    const collect = (value?: string | null) => {
      if (!value) return;
      for (const token of value.split('|')) {
        const key = this.mediaKeyFromReference(token);
        if (key) keys.add(key);
      }
    };

    collect(dto.image);
    collect(dto.imageUrl);
    for (const value of Object.values(dto.fields ?? {})) collect(value);

    return [...keys];
  }

  /** Every media reference in a product's `images` list, resolved down to storage keys. */
  private extractProductMediaKeys(images?: string[] | null): string[] {
    const keys = new Set<string>();
    for (const url of images ?? []) {
      const key = this.mediaKeyFromReference(url);
      if (key) keys.add(key);
    }
    return [...keys];
  }

  /**
   * Every UUID-shaped token inside a content record's `fields` map. The
   * schema-driven editor only ever stores reference lists there (`gallery`/
   * `products`/`faqs`-typed fields, each a `|`-joined id list) — never free
   * text — so any bare UUID found is a reference to a `CmsProduct` or
   * `CmsFaq` row. The two are validated as a single pool: we don't know
   * (without duplicating the admin client's page-section schema) which
   * specific type a given field holds, but we don't need to — either way, a
   * token that matches no row of either type is a broken reference.
   */
  private extractCandidateRecordIds(
    fields?: Record<string, string> | null,
  ): string[] {
    const ids = new Set<string>();
    for (const value of Object.values(fields ?? {})) {
      for (const token of (value ?? '').split('|')) {
        const trimmed = token.trim();
        if (UUID_PATTERN.test(trimmed)) ids.add(trimmed);
      }
    }
    return [...ids];
  }

  /** The `withReferenceLock` keys a content write touches: every media key and record id it references. */
  private referenceLockKeys(dto: ContentReferenceFields): string[] {
    return [
      ...this.extractMediaKeys(dto).map((key) => `media:${key}`),
      ...this.extractCandidateRecordIds(dto.fields).map((id) => `record:${id}`),
    ];
  }

  /** The `withReferenceLock` keys a product write touches: every media key its `images` reference. */
  private productReferenceLockKeys(images?: string[] | null): string[] {
    return this.extractProductMediaKeys(images).map((key) => `media:${key}`);
  }

  /**
   * Rejects a write that references a media key no longer in storage. Must
   * run inside the same `withReferenceLock` call as the write it guards —
   * otherwise a delete could remove the referenced object in the gap between
   * this check and the write actually landing.
   */
  private async assertMediaKeysExist(keys: string[]): Promise<void> {
    for (const key of keys) {
      if (!(await this.minioService.exists(key))) {
        throw new BadRequestException(
          `Referenced media '${key}' no longer exists. Refresh and pick another image.`,
        );
      }
    }
  }

  /**
   * Rejects a content write that references a media key no longer in
   * storage, or a product/FAQ id no longer in the database. Must run inside
   * the same `withReferenceLock` call as the write it guards — otherwise a
   * delete could remove the referenced object/row in the gap between this
   * check and the write actually landing.
   */
  private async assertReferencesExist(
    dto: ContentReferenceFields,
  ): Promise<void> {
    await this.assertMediaKeysExist(this.extractMediaKeys(dto));

    const candidateIds = this.extractCandidateRecordIds(dto.fields);
    if (candidateIds.length === 0) return;

    const [products, faqs] = await Promise.all([
      this.productRepo.find(),
      this.faqRepo.find(),
    ]);
    const knownIds = new Set([
      ...products.map((product) => product.id),
      ...faqs.map((faq) => faq.id),
    ]);
    const missing = candidateIds.filter((id) => !knownIds.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(
        `Referenced record(s) no longer exist: ${missing.join(', ')}`,
      );
    }
  }

  /**
   * Persist only the fields the caller actually submitted, as a single
   * `UPDATE ... WHERE id = ?` statement.
   *
   * The previous read-modify-`save()` pattern round-tripped the whole entity,
   * so a slow edit (e.g. a title change) that had loaded a stale copy would
   * write every column back — silently reviving a `status` that a concurrent
   * request had meanwhile changed (e.g. an unpublish). A targeted update only
   * touches the submitted columns, and the affected-row count gives us the
   * 404 without a separate read.
   */
  private async applyUpdate<Entity extends ObjectLiteral>(
    repo: Repository<Entity>,
    id: string,
    dto: object,
    notFoundMessage: string,
  ): Promise<Entity> {
    const fields = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as QueryDeepPartialEntity<Entity>;

    if (Object.keys(fields).length > 0) {
      const result = await repo.update(id, fields);
      if (!result.affected) {
        throw new NotFoundException(notFoundMessage);
      }
    }

    const updated = await repo.findOne({
      where: { id } as never,
    });
    if (!updated) {
      throw new NotFoundException(notFoundMessage);
    }
    return updated;
  }

  // ---------------------------------------------------------------------------
  // Public reads (published records only)
  // ---------------------------------------------------------------------------

  findPublishedContent(page: CmsPublishPage): Promise<CmsContent[]> {
    return this.contentRepo.find({
      where: { page, status: CmsContentStatus.PUBLISHED },
      order: { section: 'ASC', createdAt: 'ASC' },
    });
  }

  findPublishedProducts(query: QueryPublicProductsDto): Promise<CmsProduct[]> {
    const qb = this.productRepo
      .createQueryBuilder('product')
      .where('product.status = :status', {
        status: CmsProductStatus.PUBLISHED,
      });

    if (query.capacity) {
      qb.andWhere('product.capacity = :capacity', {
        capacity: query.capacity,
      });
    }

    if (query.search?.trim()) {
      qb.andWhere(
        '(product.name ILIKE :search OR product.tagline ILIKE :search)',
        { search: `%${query.search.trim()}%` },
      );
    }

    const direction = query.sort === PublicProductSort.OLDEST ? 'ASC' : 'DESC';
    qb.orderBy('product.releaseDate', direction, 'NULLS LAST').addOrderBy(
      'product.createdAt',
      direction,
    );

    return qb.getMany();
  }

  async findPublishedProduct(id: string): Promise<CmsProduct> {
    const product = await this.productRepo.findOne({
      where: { id, status: CmsProductStatus.PUBLISHED },
    });

    if (!product) {
      throw new NotFoundException(`Product with ID '${id}' not found`);
    }

    return product;
  }

  findPublishedFaqs(query: QueryPublicFaqsDto): Promise<CmsFaq[]> {
    return this.faqRepo.find({
      where: {
        status: CmsFaqStatus.PUBLISHED,
        ...(query.category ? { category: query.category } : {}),
      },
      order: { order: 'ASC', createdAt: 'ASC' },
    });
  }

  // ---------------------------------------------------------------------------
  // Media usage (checked by MediaModule before deleting an object)
  // ---------------------------------------------------------------------------

  /**
   * Whether any product or content record still references a media object by
   * its storage key. Must be checked immediately before that object is
   * deleted — otherwise a reference added after the admin's Media Library
   * client took its own snapshot (client-side compensation can't see this)
   * would be left pointing at a now-missing image.
   *
   * Products store `images` as full public URLs, and content's `image`/
   * `imageUrl` the same way, while its schema-driven `fields` map stores
   * `media:<key>` references (possibly several, `|`-joined, for gallery
   * fields) — so this checks for the key as a substring rather than parsing
   * each field's format.
   */
  async isMediaKeyReferenced(key: string): Promise<boolean> {
    const [contents, products] = await Promise.all([
      this.contentRepo.find(),
      this.productRepo.find(),
    ]);

    const usedByProduct = products.some((product) =>
      product.images.some((url) => url.includes(key)),
    );
    if (usedByProduct) return true;

    return contents.some((content) => {
      if (content.image?.includes(key)) return true;
      if (content.imageUrl?.includes(key)) return true;
      return Object.values(content.fields ?? {}).some((value) =>
        value.includes(key),
      );
    });
  }

  /**
   * Whether any content record's `fields` still features this product or FAQ
   * id (e.g. a Home "New Arrival" pick, or an FAQ picked into an accordion
   * section). Checked immediately before the record is deleted — see
   * `removeProduct`/`removeFaq` and `withReferenceLock` — so a content save
   * that picked this record after the admin client's own pre-delete snapshot
   * can't be left pointing at a deleted product/FAQ.
   */
  async isRecordIdReferenced(id: string): Promise<boolean> {
    const contents = await this.contentRepo.find();
    return contents.some((content) =>
      this.extractCandidateRecordIds(content.fields).includes(id),
    );
  }

  /**
   * Deletes a media object, atomically with a final referenced-by check:
   * rejects with `ConflictException` (rather than deleting) if a product or
   * content record still references `key`. Runs under `key`'s reference
   * lock, so it can't interleave with a content write that is validating or
   * creating a reference to the same key — see `withReferenceLock`.
   */
  async deleteMediaObject(
    key: string,
    removeFn: () => Promise<void>,
  ): Promise<void> {
    await this.withReferenceLock([`media:${key}`], async () => {
      if (await this.isMediaKeyReferenced(key)) {
        throw new ConflictException(
          `Media '${key}' is still referenced by a product or content record and cannot be deleted.`,
        );
      }
      await removeFn();
    });
  }

  // ---------------------------------------------------------------------------
  // Admin CRUD — content
  // ---------------------------------------------------------------------------

  listContent(): Promise<CmsContent[]> {
    return this.contentRepo.find({ order: { updatedAt: 'DESC' } });
  }

  async getContent(id: string): Promise<CmsContent> {
    const content = await this.contentRepo.findOne({ where: { id } });
    if (!content) {
      throw new NotFoundException(`Content with ID '${id}' not found`);
    }
    return content;
  }

  createContent(dto: CreateCmsContentDto): Promise<CmsContent> {
    return this.withReferenceLock(this.referenceLockKeys(dto), async () => {
      await this.assertReferencesExist(dto);
      return this.contentRepo.save(this.contentRepo.create(dto));
    });
  }

  async updateContent(
    id: string,
    dto: UpdateCmsContentDto,
  ): Promise<CmsContent> {
    return this.withReferenceLock(this.referenceLockKeys(dto), async () => {
      await this.assertReferencesExist(dto);
      return this.applyUpdate(
        this.contentRepo,
        id,
        dto,
        `Content with ID '${id}' not found`,
      );
    });
  }

  async removeContent(id: string): Promise<void> {
    const result = await this.contentRepo.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Content with ID '${id}' not found`);
    }
  }

  // ---------------------------------------------------------------------------
  // Admin CRUD — products
  // ---------------------------------------------------------------------------

  listProducts(): Promise<CmsProduct[]> {
    return this.productRepo.find({ order: { updatedAt: 'DESC' } });
  }

  async getProduct(id: string): Promise<CmsProduct> {
    const product = await this.productRepo.findOne({ where: { id } });
    if (!product) {
      throw new NotFoundException(`Product with ID '${id}' not found`);
    }
    return product;
  }

  createProduct(dto: CreateCmsProductDto): Promise<CmsProduct> {
    return this.withReferenceLock(
      this.productReferenceLockKeys(dto.images),
      async () => {
        await this.assertMediaKeysExist(
          this.extractProductMediaKeys(dto.images),
        );
        return this.productRepo.save(this.productRepo.create(dto));
      },
    );
  }

  async updateProduct(
    id: string,
    dto: UpdateCmsProductDto,
  ): Promise<CmsProduct> {
    return this.withReferenceLock(
      this.productReferenceLockKeys(dto.images),
      async () => {
        await this.assertMediaKeysExist(
          this.extractProductMediaKeys(dto.images),
        );
        return this.applyUpdate(
          this.productRepo,
          id,
          dto,
          `Product with ID '${id}' not found`,
        );
      },
    );
  }

  async removeProduct(id: string): Promise<void> {
    await this.withReferenceLock([`record:${id}`], async () => {
      if (await this.isRecordIdReferenced(id)) {
        throw new ConflictException(
          `Product '${id}' is still featured by CMS content and cannot be deleted.`,
        );
      }
      const result = await this.productRepo.delete(id);
      if (!result.affected) {
        throw new NotFoundException(`Product with ID '${id}' not found`);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Admin CRUD — FAQs
  // ---------------------------------------------------------------------------

  listFaqs(): Promise<CmsFaq[]> {
    return this.faqRepo.find({ order: { order: 'ASC', createdAt: 'ASC' } });
  }

  async getFaq(id: string): Promise<CmsFaq> {
    const faq = await this.faqRepo.findOne({ where: { id } });
    if (!faq) {
      throw new NotFoundException(`FAQ with ID '${id}' not found`);
    }
    return faq;
  }

  createFaq(dto: CreateCmsFaqDto): Promise<CmsFaq> {
    return this.faqRepo.save(this.faqRepo.create(dto));
  }

  async updateFaq(id: string, dto: UpdateCmsFaqDto): Promise<CmsFaq> {
    return this.applyUpdate(
      this.faqRepo,
      id,
      dto,
      `FAQ with ID '${id}' not found`,
    );
  }

  async removeFaq(id: string): Promise<void> {
    await this.withReferenceLock([`record:${id}`], async () => {
      if (await this.isRecordIdReferenced(id)) {
        throw new ConflictException(
          `FAQ '${id}' is still featured by CMS content and cannot be deleted.`,
        );
      }
      const result = await this.faqRepo.delete(id);
      if (!result.affected) {
        throw new NotFoundException(`FAQ with ID '${id}' not found`);
      }
    });
  }
}
