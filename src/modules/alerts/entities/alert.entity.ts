import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';

export enum AlertType {
  BIN_WARNING = 'bin_warning',
  BIN_FULL = 'bin_full',
  BIN_OFFLINE = 'bin_offline',
  BATTERY_LOW = 'battery_low',
  SENSOR_FAULT = 'sensor_fault',
  DAMAGE_REPORTED = 'damage_reported',
}

@Entity('alerts')
export class Alert {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id' })
  binId!: string;

  @ManyToOne(() => SmartBin, (bin) => bin.alerts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ type: 'enum', enum: AlertType })
  type!: AlertType;

  @Column({ type: 'text' })
  message!: string;

  @Column({ name: 'is_resolved', default: false })
  isResolved!: boolean;

  @Column({ name: 'triggered_at', default: () => 'now()' })
  triggeredAt!: Date;

  @Column({ name: 'resolved_at', nullable: true })
  resolvedAt!: Date;
}
