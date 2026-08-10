import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import { User } from '../../users/entities/user.entity';

@Entity('collection_logs')
export class CollectionLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id' })
  binId!: string;

  @ManyToOne(() => SmartBin, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ name: 'collector_id', nullable: true })
  collectorId?: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'collector_id' })
  collector?: User | null;

  @Column({ name: 'owner_id', nullable: true })
  ownerId?: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'owner_id' })
  owner?: User | null;

  @Column({
    name: 'fill_level_before',
    type: 'decimal',
    precision: 5,
    scale: 2,
  })
  fillLevelBefore!: number;

  @Column({
    name: 'paid_amount',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  paidAmount?: number | null;

  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  idempotencyKey?: string | null;

  @Column({ type: 'text', nullable: true })
  notes?: string | null;

  @CreateDateColumn({ name: 'collected_at', type: 'timestamptz' })
  collectedAt!: Date;
}
