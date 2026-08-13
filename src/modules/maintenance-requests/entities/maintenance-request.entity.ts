import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';

export enum MaintenanceIssueType {
  BATTERY = 'battery',
  SENSOR = 'sensor',
  HARDWARE = 'hardware',
  OTHER = 'other',
}

export enum MaintenanceStatus {
  PENDING = 'pending',
  IN_PROGRESS = 'in_progress',
  COMPLETED = 'completed',
}

@Entity('maintenance_requests')
export class MaintenanceRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id', type: 'uuid' })
  binId!: string;

  @ManyToOne(() => SmartBin, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ name: 'reported_by', type: 'uuid' })
  reportedBy!: string;

  @Column({
    name: 'issue_type',
    type: 'varchar',
    length: 50,
  })
  issueType!: MaintenanceIssueType;

  @Column({ type: 'text', nullable: true })
  description?: string;

  @Column({
    type: 'varchar',
    length: 50,
    default: MaintenanceStatus.PENDING,
  })
  status!: MaintenanceStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}
