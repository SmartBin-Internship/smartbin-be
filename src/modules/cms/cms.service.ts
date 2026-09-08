import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ObjectLiteral, Repository } from 'typeorm';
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

@Injectable()
export class CmsService {
  constructor(
    @InjectRepository(CmsContent)
    private readonly contentRepo: Repository<CmsContent>,
    @InjectRepository(CmsProduct)
    private readonly productRepo: Repository<CmsProduct>,
    @InjectRepository(CmsFaq)
    private readonly faqRepo: Repository<CmsFaq>,
  ) {}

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
    return this.contentRepo.save(this.contentRepo.create(dto));
  }

  async updateContent(
    id: string,
    dto: UpdateCmsContentDto,
  ): Promise<CmsContent> {
    return this.applyUpdate(
      this.contentRepo,
      id,
      dto,
      `Content with ID '${id}' not found`,
    );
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
    return this.productRepo.save(this.productRepo.create(dto));
  }

  async updateProduct(
    id: string,
    dto: UpdateCmsProductDto,
  ): Promise<CmsProduct> {
    return this.applyUpdate(
      this.productRepo,
      id,
      dto,
      `Product with ID '${id}' not found`,
    );
  }

  async removeProduct(id: string): Promise<void> {
    const result = await this.productRepo.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`Product with ID '${id}' not found`);
    }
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
    const result = await this.faqRepo.delete(id);
    if (!result.affected) {
      throw new NotFoundException(`FAQ with ID '${id}' not found`);
    }
  }
}
