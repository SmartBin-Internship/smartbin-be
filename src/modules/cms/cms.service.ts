import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  FindOptionsWhere,
  ObjectLiteral,
  QueryFailedError,
  Repository,
} from 'typeorm';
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
import { BatchUpdateCmsContentDto } from './dto/batch-update-cms-content.dto';
import { CreateCmsProductDto } from './dto/create-cms-product.dto';
import { UpdateCmsProductDto } from './dto/update-cms-product.dto';
import { CreateCmsFaqDto } from './dto/create-cms-faq.dto';
import { UpdateCmsFaqDto } from './dto/update-cms-faq.dto';
import {
  PublicProductSort,
  QueryPublicProductsDto,
} from './dto/query-public-products.dto';
import {
  QueryPublicFaqsDto,
  resolveQueryFaqType,
} from './dto/query-public-faqs.dto';
import { MinioService } from '../media/minio.service';
import { CmsTranslatorService } from './cms-translator.service';
import {
  CONTENT_TRANSLATION_SCHEMA,
  FAQ_TRANSLATION_SCHEMA,
  PRODUCT_TRANSLATION_SCHEMA,
  type TranslationSchema,
} from './dto/is-cms-translations.validator';
import {
  CmsLocale,
  Localized,
  localizeContent,
  localizeFaq,
  localizeProduct,
} from './cms-locale';

/** A content write's `image`/`imageUrl`/`fields` — the columns that can hold a media or record reference. */
type ContentReferenceFields = Pick<
  CreateCmsContentDto,
  'image' | 'imageUrl' | 'fields'
>;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEDIA_REFERENCE_PREFIX = 'media:';

/** Postgres `unique_violation`. */
const UNIQUE_VIOLATION = '23505';
/** Must match the constraint name in `CmsContent` and its migration. */
const SECTION_UNIQUE_CONSTRAINT = 'UQ_cms_contents_page_section';

const CONTENT_CONFLICT_MESSAGE =
  'Content was updated by another user. Refresh to see the latest version, then reapply your changes.';
const PRODUCT_CONFLICT_MESSAGE =
  'Product was updated by another user. Refresh to see the latest version, then reapply your changes.';
const CONTENT_DELETE_CONFLICT_MESSAGE =
  'Content was updated by another user since it was loaded. Refresh to see the latest version before deleting it.';
const PRODUCT_DELETE_CONFLICT_MESSAGE =
  'Product was updated by another user since it was loaded. Refresh to see the latest version before deleting it.';
const FAQ_CONFLICT_MESSAGE =
  'FAQ was updated by another user. Refresh to see the latest version, then reapply your changes.';
const FAQ_DELETE_CONFLICT_MESSAGE =
  'FAQ was updated by another user since it was loaded. Refresh to see the latest version before deleting it.';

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
    private readonly translator: CmsTranslatorService,
  ) {}

  // ---------------------------------------------------------------------------
  // Machine translation of admin writes
  // ---------------------------------------------------------------------------

  /**
   * `dto` with its Khmer/Chinese `translations` machine-generated from its
   * English (see `CmsTranslatorService`), so a record the admin writes in
   * English still reaches `?lang=km|zh` visitors. Called before any lock or
   * transaction is taken: a translation request can take seconds, and nothing
   * should be held while it waits.
   *
   * `dto` is returned untouched when the admin sent `translations` themselves,
   * when `CMS_AUTO_TRANSLATE=false`, or when an update changes no translatable
   * field (a publish toggle keeps the overlays it has). An update loads the
   * stored row so fields whose English did not change keep their existing
   * overlays; a missing row or stale `version` skips translating, since that
   * write is about to 404/409 anyway.
   */
  private async withTranslations<
    Dto extends { translations?: object; version?: number },
    Entity extends { version: number },
  >(
    dto: Dto,
    schema: TranslationSchema,
    translate: (
      english: Dto & Partial<Entity>,
      previous?: Entity,
    ) => Promise<object>,
    loadPrevious?: () => Promise<Entity | null>,
  ): Promise<Dto> {
    if (dto.translations !== undefined || !this.translator.enabled) return dto;
    const fields = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as Dto;
    if (!Object.keys(schema).some((key) => key in fields)) return dto;

    let previous: Entity | undefined;
    if (loadPrevious) {
      const found = await loadPrevious();
      if (!found || found.version !== dto.version) return dto;
      previous = found;
    }

    const english = { ...previous, ...fields } as Dto & Partial<Entity>;
    return { ...dto, translations: await translate(english, previous) };
  }

  private withContentTranslations<
    Dto extends CreateCmsContentDto | UpdateCmsContentDto,
  >(dto: Dto, id?: string): Promise<Dto> {
    return this.withTranslations(
      dto,
      CONTENT_TRANSLATION_SCHEMA,
      (english, previous?: CmsContent) =>
        this.translator.translateContent(english, previous),
      id ? () => this.contentRepo.findOne({ where: { id } }) : undefined,
    );
  }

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
      await this.acquireLocks(manager, uniqueKeys);
      return fn();
    });
  }

  /**
   * Acquires every key's transaction-scoped advisory lock on `manager`'s
   * connection, in the caller's transaction. Split out of `withReferenceLock`
   * so `batchUpdateContent` can acquire its locks and run its writes inside
   * one transaction it opens itself — `dataSource.transaction()` can't be
   * nested, so it can't call `withReferenceLock` (which opens its own).
   */
  private async acquireLocks(
    manager: EntityManager,
    sortedUniqueKeys: string[],
  ): Promise<void> {
    for (const key of sortedUniqueKeys) {
      // hashtextextended folds the key into a 64-bit id for the advisory
      // lock table; a collision would only ever over-serialize (block two
      // unrelated keys against each other), never under-serialize.
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [key],
      );
    }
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
   * atomic `UPDATE ... WHERE id = ? AND version = ?` statement, bumping
   * `version` on success.
   *
   * The previous read-modify-`save()` pattern round-tripped the whole entity,
   * so a slow edit (e.g. a title change) that had loaded a stale copy would
   * write every column back — silently reviving a `status` that a concurrent
   * request had meanwhile changed (e.g. an unpublish). A targeted update only
   * touches the submitted columns. The `version` precondition closes the
   * remaining race: without it, two requests reading the same row and each
   * updating a different subset of columns could both succeed, and whichever
   * commits last silently discards the other's read-modify-write intent even
   * though no column collided. Zero affected rows means either the row is
   * gone (404) or `version` had already moved (409) — checked with one extra
   * read rather than folded into the `UPDATE`'s result, since the statement
   * can't tell the two apart on its own.
   */
  private async applyVersionedUpdate<
    Entity extends ObjectLiteral & { id: string; version: number },
    Dto extends { version: number },
  >(
    repo: Repository<Entity>,
    id: string,
    dto: Dto,
    notFoundMessage: string,
    conflictMessage: string,
  ): Promise<Entity> {
    const { version: expectedVersion, ...rest } = dto;
    const fields = Object.fromEntries(
      Object.entries(rest as object).filter(([, value]) => value !== undefined),
    ) as QueryDeepPartialEntity<Entity>;

    if (Object.keys(fields).length === 0) {
      const current = await repo.findOne({ where: { id } as never });
      if (!current) throw new NotFoundException(notFoundMessage);
      if (current.version !== expectedVersion) {
        throw new ConflictException(conflictMessage);
      }
      return current;
    }

    const result = await repo
      .createQueryBuilder()
      .update()
      .set({
        ...fields,
        version: () => '"version" + 1',
      })
      .where('id = :id', { id })
      .andWhere('version = :expectedVersion', { expectedVersion })
      .execute();

    if (!result.affected) {
      const exists = await repo.exists({ where: { id } as never });
      if (!exists) throw new NotFoundException(notFoundMessage);
      throw new ConflictException(conflictMessage);
    }

    const updated = await repo.findOne({ where: { id } as never });
    if (!updated) {
      throw new NotFoundException(notFoundMessage);
    }
    return updated;
  }

  /**
   * Delete a row only while it is still at the version the caller loaded, as
   * a single `DELETE ... WHERE id = ? AND version = ?`.
   *
   * A delete is the most destructive write there is, so it takes the same
   * optimistic-concurrency precondition every PATCH does. An unconditional
   * delete would let an admin whose management list predates someone else's
   * edit confirm a removal from that stale row and destroy the newer record —
   * exactly what the `version` guard on the update path exists to prevent.
   * Zero affected rows means either the row is already gone (404) or its
   * version had moved on (409), which one extra read tells apart.
   */
  private async applyVersionedDelete<
    Entity extends ObjectLiteral & { id: string; version: number },
  >(
    repo: Repository<Entity>,
    id: string,
    expectedVersion: number,
    notFoundMessage: string,
    conflictMessage: string,
  ): Promise<void> {
    const result = await repo.delete({
      id,
      version: expectedVersion,
    } as FindOptionsWhere<Entity>);

    if (!result.affected) {
      const exists = await repo.exists({ where: { id } as never });
      if (!exists) throw new NotFoundException(notFoundMessage);
      throw new ConflictException(conflictMessage);
    }
  }

  /**
   * Whether `error` is the database rejecting a second record for a
   * `(page, section)` pair that already has one.
   */
  private isDuplicateSection(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) return false;
    const driverError = (error.driverError ?? {}) as {
      code?: string;
      constraint?: string;
    };
    return (
      driverError.code === UNIQUE_VIOLATION &&
      (driverError.constraint === SECTION_UNIQUE_CONSTRAINT ||
        // Some driver/pooler paths surface the failure without `constraint`
        // populated; the statement text still names it.
        error.message.includes(SECTION_UNIQUE_CONSTRAINT))
    );
  }

  /**
   * Runs a content write, turning the `(page, section)` unique violation into
   * a 409 carrying a message the admin can act on.
   *
   * This is the real decision point for two admins creating the same section
   * at once. The admin client filters used sections out of its picker and
   * re-reads the content list immediately before saving, but both checks run
   * before the request that follows them, so both clients can pass and both
   * POST; only the constraint can reject the second one. An unmapped failure
   * would reach the admin as a 500 with a driver message, so the outcome is
   * named here instead.
   */
  private async rejectDuplicateSection<T>(
    page: CmsPublishPage | undefined,
    section: string | undefined,
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!this.isDuplicateSection(error)) throw error;
      throw new ConflictException(
        `The '${page ?? 'selected'}' page already has a '${section ?? 'requested'}' section. ` +
          'Refresh the content list and edit that section instead of adding a second one.',
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Public reads (published records only)
  // ---------------------------------------------------------------------------

  /**
   * A public page's published sections in `lang` (English when omitted), with
   * media tokens resolved. Translations are merged before resolving, so a
   * translated section still shows the section's shared images.
   */
  async findPublishedContent(
    page: CmsPublishPage,
    lang?: CmsLocale,
  ): Promise<Localized<CmsContent>[]> {
    const records = await this.contentRepo.find({
      where: { page, status: CmsContentStatus.PUBLISHED },
      order: { section: 'ASC', createdAt: 'ASC' },
    });
    return records.map((record) =>
      this.withResolvedMediaUrls(localizeContent(record, lang)),
    );
  }

  /**
   * Rewrites every `media:<key>` token in a content record's `image`,
   * `imageUrl` and `fields` into the public URL for that object.
   *
   * The admin editor stores bare tokens because it resolves them against the
   * media library it loads from `GET /media`. That route is Super Admin only,
   * so the public website has no way to do the same — without this it would
   * render `src="media:hero.png"`. Read-only: the returned objects are detached
   * copies, so this never writes a resolved URL back to the row.
   */
  private withResolvedMediaUrls(
    record: Localized<CmsContent>,
  ): Localized<CmsContent> {
    const resolve = (value?: string | null) =>
      value == null
        ? value
        : value
            .split('|')
            .map((token) => {
              const trimmed = token.trim();
              return trimmed.startsWith(MEDIA_REFERENCE_PREFIX)
                ? this.minioService.urlFromKey(
                    trimmed.slice(MEDIA_REFERENCE_PREFIX.length),
                  )
                : token;
            })
            .join('|');

    return {
      ...record,
      image: resolve(record.image),
      imageUrl: resolve(record.imageUrl),
      fields: record.fields
        ? Object.fromEntries(
            Object.entries(record.fields).map(([key, value]) => [
              key,
              resolve(value) ?? '',
            ]),
          )
        : record.fields,
    };
  }

  async findPublishedProducts(
    query: QueryPublicProductsDto,
  ): Promise<Localized<CmsProduct>[]> {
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
      const search = `%${query.search.trim()}%`;
      // A visitor browsing in Khmer/Chinese types in that language, so match
      // the translated name/tagline as well as the English ones. `lang` is a
      // validated enum member, but it still goes in as a bound parameter.
      if (query.lang && query.lang !== CmsLocale.EN) {
        qb.andWhere(
          `(product.name ILIKE :search OR product.tagline ILIKE :search
            OR product.translations -> :lang ->> 'name' ILIKE :search
            OR product.translations -> :lang ->> 'tagline' ILIKE :search)`,
          { search, lang: query.lang },
        );
      } else {
        qb.andWhere(
          '(product.name ILIKE :search OR product.tagline ILIKE :search)',
          { search },
        );
      }
    }

    const direction = query.sort === PublicProductSort.OLDEST ? 'ASC' : 'DESC';
    qb.orderBy('product.releaseDate', direction, 'NULLS LAST').addOrderBy(
      'product.createdAt',
      direction,
    );

    const products = await qb.getMany();
    return products.map((product) => localizeProduct(product, query.lang));
  }

  async findPublishedProduct(
    id: string,
    lang?: CmsLocale,
  ): Promise<Localized<CmsProduct>> {
    const product = await this.productRepo.findOne({
      where: { id, status: CmsProductStatus.PUBLISHED },
    });

    if (!product) {
      throw new NotFoundException(`Product with ID '${id}' not found`);
    }

    return localizeProduct(product, lang);
  }

  async findPublishedFaqs(
    query: QueryPublicFaqsDto,
  ): Promise<Localized<CmsFaq>[]> {
    // Either field can carry the filter while cached public bundles are still
    // sending the retired one — see `resolveQueryFaqType`.
    const type = resolveQueryFaqType(query);

    const faqs = await this.faqRepo.find({
      where: {
        status: CmsFaqStatus.PUBLISHED,
        ...(type ? { type } : {}),
      },
      order: { order: 'ASC', createdAt: 'ASC' },
    });
    return faqs.map((faq) => localizeFaq(faq, query.lang));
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

  async createContent(input: CreateCmsContentDto): Promise<CmsContent> {
    const dto = await this.withContentTranslations(input);
    return this.withReferenceLock(this.referenceLockKeys(dto), async () => {
      await this.assertReferencesExist(dto);
      return this.rejectDuplicateSection(dto.page, dto.section, () =>
        this.contentRepo.save(this.contentRepo.create(dto)),
      );
    });
  }

  async updateContent(
    id: string,
    input: UpdateCmsContentDto,
  ): Promise<CmsContent> {
    const dto = await this.withContentTranslations(input, id);
    return this.withReferenceLock(this.referenceLockKeys(dto), async () => {
      await this.assertReferencesExist(dto);
      // A PATCH can move a record onto a `(page, section)` pair another
      // record already holds, so it meets the same constraint a create does.
      return this.rejectDuplicateSection(dto.page, dto.section, () =>
        this.applyVersionedUpdate(
          this.contentRepo,
          id,
          dto,
          `Content with ID '${id}' not found`,
          CONTENT_CONFLICT_MESSAGE,
        ),
      );
    });
  }

  /**
   * Create and update several content records as one all-or-nothing
   * operation: every record in the body is written inside a single
   * transaction, so a page whose sections share one publish status (the Home
   * page) can be published or unpublished as a whole. Previously the admin
   * client sent one PATCH per section, and a failure partway through left the
   * page half-published — some sections live, others not, with no way to roll
   * back what had already landed.
   *
   * `creates` is part of the same transaction rather than a separate round of
   * POSTs, which is what makes the guarantee hold the *first* time a page is
   * filled in too: creating sections up front would publish each one the
   * moment it landed, so a later failure would leave the public page showing
   * a partial version of it, and the client could only try to delete the
   * stragglers afterwards — cleanup that is best-effort by nature and leaves
   * the page partially published whenever it fails.
   *
   * Any record that fails to insert, 404s, 409s on a stale `version`, or
   * fails its reference check throws, which rolls the whole transaction back
   * — including the records earlier in the loops that had already been
   * written.
   */
  async batchUpdateContent(
    dto: BatchUpdateCmsContentDto,
  ): Promise<CmsContent[]> {
    // Translated up front, outside the transaction — see `withTranslations`.
    const [creates, items] = await Promise.all([
      Promise.all(
        (dto.creates ?? []).map((create) =>
          this.withContentTranslations(create),
        ),
      ),
      Promise.all(
        (dto.items ?? []).map((item) =>
          this.withContentTranslations(item, item.id),
        ),
      ),
    ]);
    const lockKeys = [
      ...new Set(
        [...creates, ...items].flatMap((record) =>
          this.referenceLockKeys(record),
        ),
      ),
    ].sort();

    return this.dataSource.transaction(async (manager) => {
      await this.acquireLocks(manager, lockKeys);

      for (const record of [...creates, ...items]) {
        await this.assertReferencesExist(record);
      }

      // Repository bound to this transaction's manager, so every write below
      // shares the transaction that rolls back on the first failure.
      const contentRepo = manager.getRepository(CmsContent);
      const written: CmsContent[] = [];

      for (const create of creates) {
        written.push(
          await this.rejectDuplicateSection(create.page, create.section, () =>
            contentRepo.save(contentRepo.create(create)),
          ),
        );
      }

      for (const { id, ...fields } of items) {
        written.push(
          await this.rejectDuplicateSection(fields.page, fields.section, () =>
            this.applyVersionedUpdate(
              contentRepo,
              id,
              fields,
              `Content with ID '${id}' not found`,
              CONTENT_CONFLICT_MESSAGE,
            ),
          ),
        );
      }

      return written;
    });
  }

  /**
   * `expectedVersion` is the version the admin's list was loaded at — see
   * `applyVersionedDelete` for why a delete carries one at all.
   */
  async removeContent(id: string, expectedVersion: number): Promise<void> {
    await this.applyVersionedDelete(
      this.contentRepo,
      id,
      expectedVersion,
      `Content with ID '${id}' not found`,
      CONTENT_DELETE_CONFLICT_MESSAGE,
    );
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

  async createProduct(input: CreateCmsProductDto): Promise<CmsProduct> {
    const dto = await this.withTranslations(
      input,
      PRODUCT_TRANSLATION_SCHEMA,
      (english) => this.translator.translateProduct(english),
    );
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
    input: UpdateCmsProductDto,
  ): Promise<CmsProduct> {
    const dto = await this.withTranslations(
      input,
      PRODUCT_TRANSLATION_SCHEMA,
      (english, previous?: CmsProduct) =>
        this.translator.translateProduct(english, previous),
      () => this.productRepo.findOne({ where: { id } }),
    );
    return this.withReferenceLock(
      this.productReferenceLockKeys(dto.images),
      async () => {
        await this.assertMediaKeysExist(
          this.extractProductMediaKeys(dto.images),
        );
        return this.applyVersionedUpdate(
          this.productRepo,
          id,
          dto,
          `Product with ID '${id}' not found`,
          PRODUCT_CONFLICT_MESSAGE,
        );
      },
    );
  }

  /**
   * `expectedVersion` is the version the admin's product list was loaded at —
   * see `applyVersionedDelete` for why a delete carries one at all.
   */
  async removeProduct(id: string, expectedVersion: number): Promise<void> {
    await this.withReferenceLock([`record:${id}`], async () => {
      if (await this.isRecordIdReferenced(id)) {
        throw new ConflictException(
          `Product '${id}' is still featured by CMS content and cannot be deleted.`,
        );
      }
      await this.applyVersionedDelete(
        this.productRepo,
        id,
        expectedVersion,
        `Product with ID '${id}' not found`,
        PRODUCT_DELETE_CONFLICT_MESSAGE,
      );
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

  async createFaq(input: CreateCmsFaqDto): Promise<CmsFaq> {
    const dto = await this.withTranslations(
      input,
      FAQ_TRANSLATION_SCHEMA,
      (english) => this.translator.translateFaq(english),
    );
    return this.faqRepo.save(this.faqRepo.create(dto));
  }

  /**
   * FAQs take the same `version` precondition content and products do. Being
   * edited one at a time only rules out the multi-section publish race, not two
   * admins with the same FAQ open: the form submits question, answer and
   * type together, so a version-less PATCH let the later save write all
   * three from values read before the earlier one landed, silently reverting
   * it. `applyVersionedUpdate` rejects that write with a 409 instead.
   */
  async updateFaq(id: string, input: UpdateCmsFaqDto): Promise<CmsFaq> {
    const dto = await this.withTranslations(
      input,
      FAQ_TRANSLATION_SCHEMA,
      (english, previous?: CmsFaq) =>
        this.translator.translateFaq(english, previous),
      () => this.faqRepo.findOne({ where: { id } }),
    );
    return this.applyVersionedUpdate(
      this.faqRepo,
      id,
      dto,
      `FAQ with ID '${id}' not found`,
      FAQ_CONFLICT_MESSAGE,
    );
  }

  /**
   * `expectedVersion` is the version the admin's FAQ list was loaded at — see
   * `applyVersionedDelete` for why a delete carries one at all.
   */
  async removeFaq(id: string, expectedVersion: number): Promise<void> {
    await this.withReferenceLock([`record:${id}`], async () => {
      if (await this.isRecordIdReferenced(id)) {
        throw new ConflictException(
          `FAQ '${id}' is still featured by CMS content and cannot be deleted.`,
        );
      }
      await this.applyVersionedDelete(
        this.faqRepo,
        id,
        expectedVersion,
        `FAQ with ID '${id}' not found`,
        FAQ_DELETE_CONFLICT_MESSAGE,
      );
    });
  }
}
