import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import {
  AlertType,
  AlertSeverity,
  getDefaultSeverityForType,
} from '../../../common/enums/alert-type.enum';

// Re-export so old imports still work
export { AlertType, AlertSeverity, getDefaultSeverityForType };

@Entity('alerts')
@Index('IDX_alerts_bin_id', ['binId'])
@Index('IDX_alerts_is_resolved', ['isResolved'])
@Index('IDX_alerts_triggered_at', ['triggeredAt'])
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

  @Column({
    type: 'enum',
    enum: AlertSeverity,
    default: AlertSeverity.MEDIUM,
  })
  severity!: AlertSeverity;

  @Column({ type: 'text' })
  message!: string;

  @Column({ name: 'is_resolved', default: false })
  isResolved!: boolean;

  @Column({ name: 'is_acknowledged', default: false })
  isAcknowledged!: boolean;

  @Column({ name: 'triggered_at', type: 'timestamptz', default: () => 'now()' })
  triggeredAt!: Date;

  @Column({ name: 'acknowledged_at', type: 'timestamptz', nullable: true })
  acknowledgedAt!: Date | null;

  @Column({ name: 'acknowledged_by', type: 'uuid', nullable: true })
  acknowledgedBy?: string | null;

  @Column({ name: 'acknowledgement_note', type: 'text', nullable: true })
  acknowledgementNote?: string | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;

  @Column({ name: 'resolution_notes', type: 'text', nullable: true })
  resolutionNotes?: string | null;

  @Column({ name: 'resolved_by', type: 'uuid', nullable: true })
  resolvedBy?: string | null;

  @Column({ name: 'maintenance_request_id', type: 'uuid', nullable: true })
  maintenanceRequestId?: string | null;
}
