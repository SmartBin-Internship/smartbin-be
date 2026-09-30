import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';

@Entity('sensor_readings')
@Index('IDX_sensor_readings_bin_id_recorded_at', ['binId', 'recordedAt'])
export class SensorReading {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id' })
  binId!: string;

  @ManyToOne(() => SmartBin, (bin) => bin.sensorHistory, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ name: 'fill_level_pct' })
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

  @Column({ name: 'raw_payload', type: 'text', nullable: true })
  rawPayload!: string;

  @Index('IDX_sensor_readings_recorded_at')
  @Column({ name: 'recorded_at', type: 'timestamptz', default: () => 'now()' })
  recordedAt!: Date;

  @Index('IDX_sensor_readings_deduplication_id', {
    unique: true,
    where: '"deduplication_id" IS NOT NULL',
  })
  @Column({
    name: 'deduplication_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  deduplicationId?: string | null;
}
