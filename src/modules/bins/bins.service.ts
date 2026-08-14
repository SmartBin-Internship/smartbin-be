import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import { SmartBin } from './entities/bin.entity';
import { BinStatus, BinStatusEnum } from './entities/bin-status.entity';
import { CreateBinDto } from './dto/create-bin.dto';
import { UpdateBinDto } from './dto/update-bin.dto';
import { User, UserRole } from '../users/entities/user.entity';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
}

export interface BinQueryFilters {
  search?: string;
  ownerId?: string;
  status?: BinStatusEnum;
}

export interface BinStats {
  total: number;
  available: number;
  warning: number;
  full: number;
  offline: number;
  maintenance: number;
}

// DB column defaults (must match entity / migration)
const DEFAULT_WARNING_THRESHOLD = 80;
const DEFAULT_CRITICAL_THRESHOLD = 90;

@Injectable()
export class BinsService {
  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,

    @InjectRepository(BinStatus)
    private readonly binStatusRepository: Repository<BinStatus>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    private readonly dataSource: DataSource,
  ) {}

  private async assertDeviceEuiAvailable(
    deviceEui: string,
    excludeBinId?: string,
  ): Promise<void> {
    const existing = await this.binRepository.findOne({
      where: { deviceEui },
      withDeleted: true,
    });

    if (existing && existing.id !== excludeBinId) {
      throw new ConflictException(
        `A bin with device_eui "${deviceEui}" already exists`,
      );
    }
  }

  private assertThresholdOrder(
    warning?: number | null,
    critical?: number | null,
  ): void {
    if (warning != null && critical != null && warning > critical) {
      throw new BadRequestException(
        'warningThreshold cannot be greater than criticalThreshold',
      );
    }
  }

  private async validateOwner(ownerId: string): Promise<User> {
    const owner = await this.userRepository.findOne({
      where: { id: ownerId },
    });
    if (!owner) {
      throw new BadRequestException(
        `Invalid ownerId: user "${ownerId}" does not exist`,
      );
    }
    if (owner.role !== UserRole.OWNER) {
      throw new BadRequestException(
        `Invalid ownerId: user "${ownerId}" does not have the OWNER role`,
      );
    }
    return owner;
  }

  /** Translate common Postgres constraint errors */
  private handleDbError(error: unknown): never {
    const err = error as { code?: string };
    if (err?.code === '23505') {
      throw new ConflictException('A bin with this device_eui already exists');
    }
    if (err?.code === '23503') {
      throw new BadRequestException('Invalid ownerId: user does not exist');
    }
    throw error;
  }

  async create(dto: CreateBinDto): Promise<SmartBin> {
    await this.validateOwner(dto.ownerId);
    await this.assertDeviceEuiAvailable(dto.deviceEui);

    const warning = dto.warningThreshold ?? DEFAULT_WARNING_THRESHOLD;
    const critical = dto.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;
    this.assertThresholdOrder(warning, critical);

    let savedBinId: string;

    try {
      savedBinId = await this.dataSource.transaction(
        async (transactionalEntityManager) => {
          const bin = transactionalEntityManager.create(SmartBin, {
            ...dto,
            warningThreshold: warning,
            criticalThreshold: critical,
          });
          const savedBin = await transactionalEntityManager.save(bin);

          const initialStatus = transactionalEntityManager.create(BinStatus, {
            binId: savedBin.id,
            fillLevelPct: 0,
            status: BinStatusEnum.AVAILABLE,
          });
          await transactionalEntityManager.save(initialStatus);

          return savedBin.id;
        },
      );
    } catch (error) {
      this.handleDbError(error);
    }

    return this.findOneById(savedBinId);
  }

  async findAllForUser(
    user: RequestUser,
    filters?: BinQueryFilters,
  ): Promise<SmartBin[]> {
    const query = this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .leftJoinAndSelect('bin.owner', 'owner');

    // Role scope
    if (user.role !== UserRole.SUPER_ADMIN) {
      query.andWhere('bin.ownerId = :userOwnerId', {
        userOwnerId: user.userId,
      });
    } else if (filters?.ownerId) {
      query.andWhere('bin.ownerId = :filterOwnerId', {
        filterOwnerId: filters.ownerId,
      });
    }

    // Search filter
    if (filters?.search) {
      const sanitized = filters.search.trim().replace(/[%_]/g, '\\$&');
      const term = `%${sanitized}%`;
      query.andWhere(
        '(LOWER(bin.name) LIKE LOWER(:term) OR LOWER(bin.locationName) LIKE LOWER(:term) OR LOWER(bin.deviceEui) LIKE LOWER(:term))',
        { term },
      );
    }

    // Status filter
    if (filters?.status) {
      query.andWhere('status.status = :statusFilter', {
        statusFilter: filters.status,
      });
    }

    query.orderBy('bin.createdAt', 'DESC');

    return query.getMany();
  }

  async getStatsForUser(user: RequestUser): Promise<BinStats> {
    const query = this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status');

    if (user.role !== UserRole.SUPER_ADMIN) {
      query.andWhere('bin.ownerId = :userOwnerId', {
        userOwnerId: user.userId,
      });
    }

    const bins = await query.getMany();

    const stats: BinStats = {
      total: bins.length,
      available: 0,
      warning: 0,
      full: 0,
      offline: 0,
      maintenance: 0,
    };

    for (const bin of bins) {
      const st = bin.status?.status;
      if (st === BinStatusEnum.FULL) {
        stats.full++;
      } else if (st === BinStatusEnum.WARNING) {
        stats.warning++;
      } else if (st === BinStatusEnum.OFFLINE) {
        stats.offline++;
      } else if (st === BinStatusEnum.MAINTENANCE) {
        stats.maintenance++;
      } else {
        stats.available++;
      }
    }

    return stats;
  }

  private async findOneById(id: string): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({
      where: { id },
      relations: { status: true, owner: true },
    });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }
    return bin;
  }

  async findOneForUser(id: string, user: RequestUser): Promise<SmartBin> {
    const bin = await this.findOneById(id);

    if (user.role !== UserRole.SUPER_ADMIN && bin.ownerId !== user.userId) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    return bin;
  }

  async update(id: string, dto: UpdateBinDto): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (dto.ownerId) {
      await this.validateOwner(dto.ownerId);
    }

    if (dto.deviceEui) {
      await this.assertDeviceEuiAvailable(dto.deviceEui, id);
    }

    const warning = dto.warningThreshold ?? bin.warningThreshold;
    const critical = dto.criticalThreshold ?? bin.criticalThreshold;
    this.assertThresholdOrder(warning, critical);

    Object.assign(bin, dto);

    try {
      await this.binRepository.save(bin);
    } catch (error) {
      this.handleDbError(error);
    }

    return this.findOneById(id);
  }

  async updateStatus(id: string, newStatus: BinStatusEnum): Promise<SmartBin> {
    await this.findOneById(id);

    let binStatus = await this.binStatusRepository.findOne({
      where: { binId: id },
    });

    const now = new Date();

    if (!binStatus) {
      binStatus = this.binStatusRepository.create({
        binId: id,
        fillLevelPct: 0,
        status: newStatus,
        recordedAt: now,
      });
    } else {
      binStatus.status = newStatus;
      binStatus.recordedAt = now;
    }

    await this.binStatusRepository.save(binStatus);
    return this.findOneById(id);
  }

  async assignOwner(binId: string, ownerId: string): Promise<SmartBin> {
    await this.validateOwner(ownerId);
    const bin = await this.binRepository.findOne({ where: { id: binId } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    bin.ownerId = ownerId;
    await this.binRepository.save(bin);
    return this.findOneById(binId);
  }

  async remove(id: string): Promise<void> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }
    await this.binRepository.softDelete(id);
  }
}
