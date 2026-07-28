import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';

@Entity('gateways')
export class Gateway {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ length: 100, unique: true })
  eui!: string;

  @Column({ length: 150 })
  name!: string;

  @Column({ name: 'is_online', default: false })
  isOnline!: boolean;

  @Column({ name: 'last_seen_at', nullable: true })
  lastSeenAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => SmartBin, (bin) => bin.gateway)
  smartBins!: SmartBin[];
}
