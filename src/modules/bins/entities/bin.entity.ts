import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Station } from '../../stations/entities/station.entity';
import { Gateway } from '../../gateways/entities/gateway.entity';
import { BinStatus } from '../entities/bin-status.entity';
import { SensorReading } from '../../sensor-readings/entities/sensor-reading.entity';
import { Alert } from '../../alerts/entities/alert.entity';
import { CollectionLog } from '../../collection-history/entities/collection-history.entity';
import { MaintenanceRequest } from '../../maintenance/entities/maintenance-request.entity';

@Entity('smart_bins')
export class SmartBin {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'owner_id' })
  ownerId!: string;

  @ManyToOne(() => User, (user) => user.smartBins, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner!: User;

  @Column({ name: 'station_id', nullable: true })
  stationId!: string;

  @ManyToOne(() => Station, (station) => station.smartBins, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'station_id' })
  station!: Station;

  @Column({ name: 'gateway_id', nullable: true })
  gatewayId!: string;

  @ManyToOne(() => Gateway, (gw) => gw.smartBins, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'gateway_id' })
  gateway!: Gateway;

  @Column({ name: 'device_eui', length: 100, unique: true })
  deviceEui!: string;

  @Column({ length: 150 })
  name!: string;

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

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToOne(() => BinStatus, (status) => status.bin)
  status!: BinStatus;

  @OneToMany(() => SensorReading, (sr) => sr.bin)
  sensorHistory!: SensorReading[];

  @OneToMany(() => Alert, (a) => a.bin)
  alerts!: Alert[];

  @OneToMany(() => CollectionLog, (log) => log.bin)
  collectionLogs!: CollectionLog[];

  @OneToMany(() => MaintenanceRequest, (mr) => mr.bin)
  maintenanceRequests!: MaintenanceRequest[];
}
