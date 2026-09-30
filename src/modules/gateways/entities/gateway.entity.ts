import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import { Alert } from '../../alerts/entities/alert.entity';

@Entity('gateways')
@Index('IDX_gateways_district', ['district'])
export class Gateway {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 100, unique: true })
  eui!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description?: string | null;

  @Column({
    name: 'location_name',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  locationName?: string | null;

  /** Municipal district or jurisdiction (e.g. Daun Penh, Chamkar Mon) */
  @Column({ type: 'varchar', length: 100, nullable: true })
  district?: string | null;

  @Column({ type: 'decimal', precision: 9, scale: 6, nullable: true })
  latitude?: number | null;

  @Column({ type: 'decimal', precision: 9, scale: 6, nullable: true })
  longitude?: number | null;

  @Column({ name: 'is_online', type: 'boolean', default: false })
  isOnline!: boolean;

  @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
  lastSeenAt?: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt?: Date | null;

  @OneToMany(() => SmartBin, (bin) => bin.gateway)
  bins!: SmartBin[];

  @OneToMany(() => Alert, (alert) => alert.gateway)
  alerts!: Alert[];
}
