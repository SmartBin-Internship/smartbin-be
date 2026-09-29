import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import type { CmsContentTranslation, CmsTranslations } from '../cms-locale';

export enum CmsContentType {
  PAGE = 'page',
}

export enum CmsContentStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  UNPUBLISHED = 'unpublished',
}

export enum CmsPublishPage {
  HOME = 'home',
  ABOUT = 'about',
  PRODUCTS = 'products',
  CONTACT = 'contact',
  LIVEMAP = 'livemap',
}

@Entity('cms_contents')
@Index(['page', 'status'])
/**
 * One record per `(page, section)`. The public site resolves a section by
 * matching this exact pair (`usePageContent`), so a second row for the same
 * pair makes which content renders ambiguous. The admin client filters
 * already-used sections out of its picker, but that check-then-create is not
 * atomic: two admins can both pass it and both POST. This constraint is the
 * only place that race can actually be decided, and `CmsService` turns the
 * resulting unique violation into a 409 — see `rejectDuplicateSection`.
 */
@Unique('UQ_cms_contents_page_section', ['page', 'section'])
export class CmsContent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'enum', enum: CmsContentType })
  type!: CmsContentType;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'enum', enum: CmsPublishPage })
  page!: CmsPublishPage;

  @Column({ type: 'varchar', length: 255 })
  section!: string;

  @Column({ type: 'varchar', length: 255 })
  heading!: string;

  @Column({ type: 'text' })
  body!: string;

  @Column({
    type: 'enum',
    enum: CmsContentStatus,
    default: CmsContentStatus.DRAFT,
  })
  status!: CmsContentStatus;

  @Column({ type: 'varchar', length: 500, nullable: true })
  image?: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true, name: 'image_url' })
  imageUrl?: string | null;

  @Column({
    type: 'varchar',
    length: 255,
    nullable: true,
    name: 'button_label',
  })
  buttonLabel?: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true, name: 'button_url' })
  buttonUrl?: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'publish_date' })
  publishDate?: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'start_date' })
  startDate?: Date | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'end_date' })
  endDate?: Date | null;

  /**
   * Arbitrary per-field map for the admin's schema-driven page-section editor
   * (e.g. `{ eyebrow, title, slides }` for the Home hero section). `heading`/
   * `body`/`image` above stay the derived summary the public site and the
   * content list read; this column is admin-editor state only.
   */
  @Column({ type: 'jsonb', nullable: true })
  fields?: Record<string, string> | null;

  /**
   * Khmer/Chinese overlays of the columns above, keyed by locale. English stays
   * in the columns themselves; `/public/content?lang=` merges the requested
   * locale over it field by field (see `localizeContent`).
   */
  @Column({ type: 'jsonb', default: {} })
  translations!: CmsTranslations<CmsContentTranslation>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  /**
   * Optimistic-concurrency token — see `CmsService.applyVersionedUpdate`. A
   * PATCH must submit the `version` it last read; the update only lands (and
   * bumps this) if it still matches, otherwise the write is rejected with a
   * 409 instead of silently overwriting a concurrent edit.
   */
  @Column({ type: 'int', default: 1 })
  version!: number;
}
