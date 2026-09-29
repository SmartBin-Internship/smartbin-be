import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { CmsProductTranslation, CmsTranslations } from '../cms-locale';

export enum CmsProductCapacity {
  L5 = '5L',
  L10 = '10L',
  L20 = '20L',
  L50 = '50L',
}

export enum CmsProductStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  UNPUBLISHED = 'unpublished',
}

@Entity('cms_products')
@Index(['capacity', 'status'])
export class CmsProduct {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'enum', enum: CmsProductCapacity })
  capacity!: CmsProductCapacity;

  @Column({ type: 'varchar', length: 255 })
  tagline!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  price?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  badge?: string | null;

  @Column({ type: 'timestamptz', nullable: true, name: 'release_date' })
  releaseDate?: Date | null;

  @Column({ type: 'jsonb', default: [] })
  images!: string[];

  @Column({ type: 'jsonb', default: [] })
  features!: string[];

  @Column({ type: 'jsonb', default: [] })
  benefits!: string[];

  @Column({ type: 'jsonb', default: [] })
  specifications!: Array<{ id: string; label: string; value: string }>;

  @Column({ type: 'jsonb', default: [] })
  applications!: string[];

  @Column({
    type: 'enum',
    enum: CmsProductStatus,
    default: CmsProductStatus.DRAFT,
  })
  status!: CmsProductStatus;

  /**
   * Khmer/Chinese overlays of the product's copy — see `localizeProduct`.
   * `images`, `price`, `capacity` and `releaseDate` are shared by every locale.
   */
  @Column({ type: 'jsonb', default: {} })
  translations!: CmsTranslations<CmsProductTranslation>;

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
