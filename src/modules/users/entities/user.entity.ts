import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  Index,
} from 'typeorm';
import { SmartBin } from '../../bins/entities/bin.entity';
import { ApiHideProperty } from '@nestjs/swagger';

export enum UserRole {
  SUPER_ADMIN = 'super_admin',
  SUB_ADMIN = 'sub_admin',
  OWNER = 'owner',
  COLLECTOR = 'collector',
  TECHNICIAN = 'technician',
}

@Entity('users')
@Index('IDX_users_district', ['district'])
export class User {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ length: 100 })
  name!: string;

  @Column({ length: 255, unique: true })
  email!: string;

  /** Password hash (hidden from API docs) */
  @ApiHideProperty()
  @Column({ name: 'password_hash', select: false })
  passwordHash!: string;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.OWNER })
  role!: UserRole;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  /** Avatar image URL (S3/Cloudinary)  */
  @Column({ type: 'varchar', length: 500, nullable: true })
  avatar_url?: string | null;

  /** Contact phone number (international format)  */
  @Column({ type: 'varchar', length: 20, nullable: true })
  phone?: string | null;

  /** Assigned location or route */
  @Column({ type: 'varchar', length: 255, nullable: true })
  location?: string | null;

  /** Assigned municipal district jurisdiction (e.g. for Sub-Admin) */
  @Column({ type: 'varchar', length: 100, nullable: true })
  district?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  /** Smart bins owned by this user (internal relation) */
  @ApiHideProperty()
  @OneToMany(() => SmartBin, (bin) => bin.owner)
  smartBins!: SmartBin[];
}
