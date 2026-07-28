import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import { User } from '../../users/entities/user.entity';

@Entity('collection_logs')
export class CollectionLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'bin_id' })
  binId!: string;

  @ManyToOne(() => SmartBin, (bin) => bin.collectionLogs, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'bin_id' })
  bin!: SmartBin;

  @Column({ name: 'collector_id' })
  collectorId!: string;

  @ManyToOne(() => User, (user) => user.collectionLogs, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'collector_id' })
  collector!: User;

  @Column({ type: 'text', nullable: true })
  note!: string;

  @Column({ name: 'collected_at', default: () => 'now()' })
  collectedAt!: Date;
}
