import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import { Station } from '../../stations/entities/station.entity';
import { CollectionLog } from '../../collection-history/entities/collection-history.entity';
import { MaintenanceRequest } from '../../maintenance/entities/maintenance-request.entity';
import { Page } from '../../cms/entities/page.entity';

export enum UserRole {
  SUPER_ADMIN = 'super_admin',
  OWNER = 'owner',
  COLLECTOR = 'collector',
}

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ length: 100 })
  name!: string;

  @Column({ length: 255, unique: true })
  email!: string;

  @Column({ name: 'password_hash' })
  passwordHash!: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.OWNER })
  role!: UserRole;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => SmartBin, (bin) => bin.owner)
  smartBins!: SmartBin[];

  @OneToMany(() => Station, (station) => station.owner)
  stations!: Station[];

  @OneToMany(() => CollectionLog, (log) => log.collector)
  collectionLogs!: CollectionLog[];

  // Add these 3 relationships inside the class
  @OneToMany(() => MaintenanceRequest, (req) => req.reporter)
  reportedMaintenanceRequests!: MaintenanceRequest[];

  @OneToMany(() => MaintenanceRequest, (req) => req.assignedTo)
  assignedMaintenanceRequests!: MaintenanceRequest[];

  @OneToMany(() => Page, (page) => page.author)
  authoredPages!: Page[];
}
