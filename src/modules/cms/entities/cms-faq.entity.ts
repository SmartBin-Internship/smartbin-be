import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { CmsFaqTranslation, CmsTranslations } from '../cms-locale';

/**
 * The kind of question being asked, used to group the admin FAQ list.
 *
 * Replaces the original enum (General / SmartBin Usage / Collection / Billing /
 * Troubleshooting), which had drifted: `Billing` named a domain this product
 * has no module for, and `Troubleshooting` a support surface the public site
 * does not offer — neither was ever used by a seeded or authored FAQ. These
 * values are each anchored to a real backend domain so the same drift does not
 * recur.
 *
 * Note this is unrelated to `CmsContentType`, which records what shape a
 * content record is (`page`), not what it is about.
 */
export enum CmsFaqType {
  /** What Smart Bin is and who it is for. */
  GENERAL = 'general',
  /** Bins, capacities, specifications, pricing. */
  PRODUCTS = 'products',
  /** Setup, deployment, onboarding. */
  INSTALLATION = 'installation',
  /** Sensors, fill levels, live map, alerts. */
  MONITORING = 'monitoring',
  /** Scheduling, routes, crews. */
  COLLECTION = 'collection',
  /** Contacting the team, response times, maintenance. */
  SUPPORT = 'support',
}

export enum CmsFaqStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  UNPUBLISHED = 'unpublished',
}

@Entity('cms_faqs')
@Index(['type', 'status'])
export class CmsFaq {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'int', default: 0 })
  order!: number;

  @Column({ type: 'varchar', length: 500 })
  question!: string;

  @Column({ type: 'text' })
  answer!: string;

  @Column({ type: 'enum', enum: CmsFaqType })
  type!: CmsFaqType;

  @Column({
    type: 'enum',
    enum: CmsFaqStatus,
    default: CmsFaqStatus.DRAFT,
  })
  status!: CmsFaqStatus;

  /** Khmer/Chinese overlays of `question`/`answer` — see `localizeFaq`. */
  @Column({ type: 'jsonb', default: {} })
  translations!: CmsTranslations<CmsFaqTranslation>;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;

  /**
   * Optimistic-concurrency token — see `CmsService.applyVersionedUpdate`, and
   * `CmsContent.version` for the same column on content.
   *
   * The FAQ form submits every editable field at once, so two admins who both
   * opened the same FAQ would otherwise overwrite each other wholesale: the
   * second save carries a `question`/`answer`/`type` triple read before
   * the first one landed, and a version-less PATCH has no way to notice. A
   * PATCH must now submit the `version` it last read, and the write only lands
   * (bumping this) while it still matches.
   */
  @Column({ type: 'int', default: 1 })
  version!: number;
}
