import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';

export enum PageStatus {
  DRAFT = 'draft',
  PUBLISHED = 'published',
  ARCHIVED = 'archived',
}

@Entity('pages')
export class Page {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ length: 150 })
  title!: string;

  @Column({ length: 150, unique: true })
  slug!: string; // e.g. "about-us", "terms-and-conditions"

  @Column({ type: 'text', nullable: true })
  content!: string; // Can store raw HTML, markdown, or JSON string for page builder

  @Column({
    type: 'enum',
    enum: PageStatus,
    default: PageStatus.DRAFT,
  })
  status!: PageStatus;

  @Column({ name: 'author_id' })
  authorId!: string;

  @ManyToOne(() => User, (user) => user.authoredPages, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'author_id' })
  author!: User;

  // SEO Fields (Optional but standard for CMS)
  @Column({ name: 'meta_title', length: 150, nullable: true })
  metaTitle!: string;

  @Column({ name: 'meta_description', length: 255, nullable: true })
  metaDescription!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
