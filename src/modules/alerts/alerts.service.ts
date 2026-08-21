import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Alert } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserRole } from '../users/entities/user.entity';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
}

@Injectable()
export class AlertsService {
  constructor(
    @InjectRepository(Alert)
    private readonly alertRepository: Repository<Alert>,

    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,
  ) {}

  /**
   * Get all alerts for the logged-in owner
   * (Super Admin can see all)
   */
  async findAllForUser(user: RequestUser): Promise<Alert[]> {
    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .orderBy('alert.triggeredAt', 'DESC');

    // Owner can only see alerts of their own bins
    if (user.role !== UserRole.SUPER_ADMIN) {
      query.andWhere('bin.ownerId = :ownerId', { ownerId: user.userId });
    }

    return query.getMany();
  }

  /**
   * Get only unresolved alerts for the owner
   */
  async findUnresolvedForUser(user: RequestUser): Promise<Alert[]> {
    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .where('alert.isResolved = false')
      .orderBy('alert.triggeredAt', 'DESC');

    if (user.role !== UserRole.SUPER_ADMIN) {
      query.andWhere('bin.ownerId = :ownerId', { ownerId: user.userId });
    }

    return query.getMany();
  }

  /**
   * Mark an alert as resolved
   */
  async resolve(alertId: string, user: RequestUser): Promise<Alert> {
    const alert = await this.alertRepository.findOne({
      where: { id: alertId },
      relations: { bin: true },
    });

    if (!alert) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    // Owner can only resolve their own alerts
    if (
      user.role !== UserRole.SUPER_ADMIN &&
      alert.bin.ownerId !== user.userId
    ) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    alert.isResolved = true;
    alert.resolvedAt = new Date();

    return this.alertRepository.save(alert);
  }
}
