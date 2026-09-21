import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  DeleteDateColumn,
  ManyToOne,
  OneToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { BinStatus } from '../entities/bin-status.entity';
import { SensorReading } from '../../sensor-readings/entities/sensor-reading.entity';
import { Alert } from '../../alerts/entities/alert.entity';
import { Gateway } from '../../gateways/entities/gateway.entity';

@Entity('smart_bins')
@Index('IDX_smart_bins_district', ['district'])
export class SmartBin {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'owner_id' })
  ownerId!: string;

  @ManyToOne(() => User, (user) => user.smartBins, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner!: User;

  @Column({ name: 'gateway_id', type: 'uuid', nullable: true })
  gatewayId?: string | null;

  @ManyToOne(() => Gateway, (gateway) => gateway.bins, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'gateway_id' })
  gateway?: Gateway | null;

  @Column({ name: 'device_eui', length: 100, unique: true })
  deviceEui!: string;

  @Column({ length: 150 })
  name!: string;

  @Column({ name: 'location_name', length: 255, nullable: true })
  locationName!: string;

  /** Municipal district or jurisdiction (e.g. Daun Penh, Chamkar Mon) */
  @Column({ type: 'varchar', length: 100, nullable: true })
  district?: string | null;

  @Column({ type: 'decimal', precision: 9, scale: 6, nullable: true })
  latitude!: number;

  @Column({ type: 'decimal', precision: 9, scale: 6, nullable: true })
  longitude!: number;

  @Column({
    name: 'bin_depth_cm',
    type: 'decimal',
    precision: 6,
    scale: 2,
    default: 100,
  })
  binDepthCm!: number;

  @Column({ name: 'warning_threshold', default: 80 })
  warningThreshold!: number;

  @Column({ name: 'critical_threshold', default: 90 })
  criticalThreshold!: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt!: Date | null;

  @OneToOne(() => BinStatus, (status) => status.bin)
  status!: BinStatus;

  @OneToMany(() => SensorReading, (sr) => sr.bin)
  sensorHistory!: SensorReading[];

  @OneToMany(() => Alert, (a) => a.bin)
  alerts!: Alert[];
}
