import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum CmsProductCategory {
  SMART_BINS = 'Smart Bins',
  WASTE_ANALYTICS = 'Waste Analytics',
  COLLECTIONS = 'Collections',
  SENSORS = 'Sensors',
}

export enum CmsProductStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  UNPUBLISHED = 'unpublished',
}

@Entity('cms_products')
@Index(['category', 'status'])
export class CmsProduct {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ type: 'enum', enum: CmsProductCategory })
  category!: CmsProductCategory;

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

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
