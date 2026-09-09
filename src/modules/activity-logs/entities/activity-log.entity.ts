import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { ActivityStatus } from '../enums/activity-action.enum';

@Entity('activity_logs')
@Index('IDX_activity_logs_created_at', ['createdAt'])
@Index('IDX_activity_logs_user_id', ['userId'])
@Index('IDX_activity_logs_resource', ['resource'])
@Index('IDX_activity_logs_action', ['action'])
@Index('IDX_activity_logs_district', ['district'])
@Index('IDX_activity_logs_resource_id', ['resourceId'])
@Index('IDX_activity_logs_status', ['status'])
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId?: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user?: User | null;

  @Column({ name: 'user_name', type: 'varchar', length: 150, nullable: true })
  userName?: string | null;

  @Column({ name: 'user_email', type: 'varchar', length: 255, nullable: true })
  userEmail?: string | null;

  @Column({ name: 'user_role', type: 'varchar', length: 50, nullable: true })
  userRole?: string | null;

  @Column({ type: 'varchar', length: 100 })
  action!: string;

  @Column({ type: 'varchar', length: 100 })
  resource!: string;

  @Column({ name: 'resource_id', type: 'varchar', length: 255, nullable: true })
  resourceId?: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  district?: string | null;

  @Column({ type: 'text', nullable: true })
  details?: string | null;

  @Column({ type: 'jsonb', nullable: true })
  metadata?: Record<string, any> | null;

  @Column({ name: 'ip_address', type: 'varchar', length: 100, nullable: true })
  ipAddress?: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent?: string | null;

  @Column({
    type: 'varchar',
    length: 20,
    default: ActivityStatus.SUCCESS,
  })
  status!: ActivityStatus;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage?: string | null;

  /**
   * Immutable timestamp: activity logs are append-only audit records.
   * No updatedAt or deletedAt exists on this entity.
   */
  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;
}
