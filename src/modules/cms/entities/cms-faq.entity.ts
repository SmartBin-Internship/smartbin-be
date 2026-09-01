import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export enum CmsFaqCategory {
  GENERAL = 'General',
  SMARTBIN_USAGE = 'SmartBin Usage',
  COLLECTION = 'Collection',
  BILLING = 'Billing',
  TROUBLESHOOTING = 'Troubleshooting',
}

export enum CmsFaqStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  UNPUBLISHED = 'unpublished',
}

@Entity('cms_faqs')
@Index(['category', 'status'])
export class CmsFaq {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'int', default: 0 })
  order!: number;

  @Column({ type: 'varchar', length: 500 })
  question!: string;

  @Column({ type: 'text' })
  answer!: string;

  @Column({ type: 'enum', enum: CmsFaqCategory })
  category!: CmsFaqCategory;

  @Column({
    type: 'enum',
    enum: CmsFaqStatus,
    default: CmsFaqStatus.DRAFT,
  })
  status!: CmsFaqStatus;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}
