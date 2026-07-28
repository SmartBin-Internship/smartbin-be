import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';

@Entity('sensor_readings')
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

  @Column({ name: 'raw_payload', type: 'text', nullable: true })
  rawPayload!: string;

  @Column({ name: 'recorded_at', default: () => 'now()' })
  recordedAt!: Date;
}
