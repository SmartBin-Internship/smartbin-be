import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  OneToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from './bin.entity';

export enum BinStatusEnum {
  AVAILABLE = 'available',
  WARNING = 'warning',
  FULL = 'full',
  OFFLINE = 'offline',
  MAINTENANCE = 'maintenance',
}
@Entity('bin_statuses')
export class BinStatus {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id', unique: true })
  binId!: string;

  @OneToOne(() => SmartBin, (bin) => bin.status, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ name: 'fill_level_pct', default: 0 })
  fillLevelPct!: number;

  @Column({ name: 'battery_pct', nullable: true })
  batteryPct!: number;

  @Column({ name: 'rssi', type: 'integer', nullable: true })
  rssi!: number | null;

  @Column({
    name: 'snr',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  snr!: number | null;

  @Column({
    type: 'enum',
    enum: BinStatusEnum,
    default: BinStatusEnum.AVAILABLE,
  })
  status!: BinStatusEnum;

  @Column({
    name: 'recorded_at',
    type: 'timestamptz',
    nullable: true,
    default: null,
  })
  recordedAt!: Date | null;

  @Column({
    name: 'last_collected_at',
    type: 'timestamptz',
    nullable: true,
    default: null,
  })
  lastCollectedAt!: Date | null;
}
