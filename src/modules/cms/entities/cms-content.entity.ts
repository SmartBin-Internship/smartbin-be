import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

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

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
