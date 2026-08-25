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
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import {
  Alert,
  AlertType,
  getDefaultSeverityForType,
} from '../alerts/entities/alert.entity';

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
      .leftJoinAndSelect('bin.owner', 'owner')
      .leftJoinAndSelect('bin.gateway', 'gateway');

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
      relations: { status: true, owner: true, gateway: true },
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

  /**
   * Simulator: Inject fake sensor data + create alert if needed
   * - Enforces the same ownership rule as findOneForUser: non-admins may
   *   only simulate readings for bins they own
   * - Refuses to run against a bin an admin has set to MAINTENANCE or
   *   OFFLINE, so the simulator can't be used to silently reactivate it
   * - Creates a sensor_reading
   * - Updates bin_statuses
   * - Creates alert (bin_warning / bin_full) when threshold is crossed
   */
  async simulateSensorReading(
    binId: string,
    user: RequestUser,
    fillLevelPct: number,
    batteryPct?: number,
    rssi?: number,
    snr?: number,
  ): Promise<SmartBin> {
    // 1. Validate bin exists
    const bin = await this.binRepository.findOne({
      where: { id: binId },
      relations: { status: true },
    });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    // 1a. Ownership check — mirrors findOneForUser. Non-admins can only
    // simulate readings for bins they own. 404 (not 403) so ownership
    // of an unowned bin ID can't be probed for.
    if (user.role !== UserRole.SUPER_ADMIN && bin.ownerId !== user.userId) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    // 1b. Administratively-set states are off-limits to the simulator.
    // A super admin explicitly disabled or is servicing this bin — a
    // simulated reading must not silently reactivate it.
    const existingStatus = bin.status?.status;
    if (
      existingStatus === BinStatusEnum.OFFLINE ||
      existingStatus === BinStatusEnum.MAINTENANCE
    ) {
      throw new BadRequestException(
        `Cannot simulate a sensor reading while bin is ${existingStatus}. Use PATCH /bins/:id/status to change it first.`,
      );
    }

    // 2. Clamp values
    const fill = Math.max(0, Math.min(100, Math.round(fillLevelPct)));
    const battery =
      batteryPct != null
        ? Math.max(0, Math.min(100, Math.round(batteryPct)))
        : undefined;
    const rssiValue = rssi ?? undefined;
    const snrValue = snr ?? undefined;

    // 3. Decide new status
    let newStatus = BinStatusEnum.AVAILABLE;
    if (fill >= bin.criticalThreshold) {
      newStatus = BinStatusEnum.FULL;
    } else if (fill >= bin.warningThreshold) {
      newStatus = BinStatusEnum.WARNING;
    }

    const now = new Date();
    const previousStatus = bin.status?.status;

    // 4. Transaction
    try {
      await this.dataSource.transaction(async (manager) => {
        // 4.1 Insert sensor_reading — use entity + camelCase property names,
        // NOT the raw table name with snake_case keys. Using a raw string
        // target causes TypeORM to silently drop unrecognized keys to
        // DEFAULT, which crashes on the not-null bin_id column.
        await manager.insert(SensorReading, {
          binId: binId,
          fillLevelPct: fill,
          batteryPct: battery ?? undefined,
          rssi: rssiValue ?? null,
          snr: snrValue ?? null,
          rawPayload: JSON.stringify({
            source: 'simulator',
            fillLevelPct: fill,
            batteryPct: battery ?? null,
            at: now.toISOString(),
          }),
          recordedAt: now,
        });

        // 4.2 Update or create bin_statuses
        let binStatus = await manager.findOne(BinStatus, {
          where: { binId },
        });

        if (!binStatus) {
          binStatus = manager.create(BinStatus, {
            binId,
            fillLevelPct: fill,
            status: newStatus,
            recordedAt: now,
            ...(battery !== undefined && { batteryPct: battery }),
            ...(rssiValue !== undefined && { rssi: rssiValue }),
            ...(snrValue !== undefined && { snr: snrValue }),
          });
        } else {
          binStatus.fillLevelPct = fill;
          binStatus.status = newStatus;
          binStatus.recordedAt = now;
          if (battery !== undefined) binStatus.batteryPct = battery;
          if (rssiValue !== undefined) binStatus.rssi = rssiValue;
          if (snrValue !== undefined) binStatus.snr = snrValue;
        }

        await manager.save(binStatus);

        // 4.3 Create Alert if status changed to WARNING or FULL
        if (
          (newStatus === BinStatusEnum.WARNING ||
            newStatus === BinStatusEnum.FULL) &&
          newStatus !== previousStatus
        ) {
          const alertType =
            newStatus === BinStatusEnum.FULL
              ? AlertType.BIN_FULL
              : AlertType.BIN_WARNING;
          const message =
            newStatus === BinStatusEnum.FULL
              ? `Bin "${bin.name}" is FULL (${fill}%)`
              : `Bin "${bin.name}" is in WARNING state (${fill}%)`;

          // Check if there is already an unresolved alert of the same type.
          // Using the Alert entity here too (not a raw table name) keeps
          // property names typo-safe and consistent with the insert below.
          const existingAlert = await manager
            .createQueryBuilder(Alert, 'a')
            .select('a.id')
            .where('a.binId = :binId', { binId })
            .andWhere('a.type = :type', { type: alertType })
            .andWhere('a.isResolved = false')
            .getOne();

          if (!existingAlert) {
            // Insert into alerts — same rule applies: entity class +
            // camelCase property names, not raw table name + snake_case.
            await manager.insert(Alert, {
              binId: binId,
              type: alertType,
              severity: getDefaultSeverityForType(alertType),
              message: message,
              isResolved: false,
              triggeredAt: now,
              resolvedAt: undefined,
            });
          }
        }
      });
    } catch (error) {
      this.handleDbError(error);
    }

    // 5. Return updated bin
    return this.findOneById(binId);
  }
}
