import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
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
import {
  assertDistrictJurisdiction,
  isMatchingDistrict,
  buildDistrictWhereClause,
  extractDistrictFromLocation,
  toCanonicalDistrictName,
} from '../../common/utils/district-jurisdiction.util';
import { WebsocketService } from '../websocket/websocket.service';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface BinQueryFilters {
  search?: string;
  ownerId?: string;
  status?: BinStatusEnum;
  district?: string;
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

    private readonly websocketService: WebsocketService,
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

  async create(dto: CreateBinDto, user?: RequestUser): Promise<SmartBin> {
    if (user?.role === UserRole.SUB_ADMIN) {
      if (dto.district === null) {
        throw new ForbiddenException(
          'Forbidden: Sub-Administrators cannot set district to null',
        );
      }
      if (dto.district === undefined && user.district) {
        dto.district = user.district;
      }
      assertDistrictJurisdiction(
        user,
        dto.district,
        dto.locationName,
        'register smart bin',
      );
    }

    const owner = await this.validateOwner(dto.ownerId);
    await this.assertDeviceEuiAvailable(dto.deviceEui);

    // Auto-derive district if not provided or empty
    if (!dto.district || !dto.district.trim()) {
      const derived =
        extractDistrictFromLocation(dto.locationName) ||
        (owner.district ? toCanonicalDistrictName(owner.district) : null) ||
        extractDistrictFromLocation(owner.location);
      if (derived) {
        dto.district = toCanonicalDistrictName(derived) || derived.trim();
      }
    } else {
      dto.district =
        toCanonicalDistrictName(dto.district) || dto.district.trim();
    }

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
            recordedAt: new Date(),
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

    // Role scope:
    // - OWNER is restricted to own bins.
    // - SUB_ADMIN is restricted to bins within their assigned district.
    // - SUPER_ADMIN and TECHNICIAN have platform-wide visibility across all districts.
    if (user.role === UserRole.OWNER) {
      query.andWhere('bin.ownerId = :userOwnerId', {
        userOwnerId: user.userId,
      });
    } else if (user.role === UserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        user.district,
      );
      if (clause) {
        query.andWhere(clause.sql, clause.params);
      } else {
        query.andWhere('1 = 0');
      }
      if (filters?.ownerId) {
        query.andWhere('bin.ownerId = :filterOwnerId', {
          filterOwnerId: filters.ownerId,
        });
      }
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

    // District filter
    if (filters?.district && filters.district !== 'all') {
      const filterClause = buildDistrictWhereClause(
        'bin.district',
        'filterDist',
        filters.district,
      );
      if (filterClause) {
        query.andWhere(filterClause.sql, filterClause.params);
      }
    }

    query.orderBy('bin.createdAt', 'DESC');

    return query.getMany();
  }

  async getStatsForUser(
    user: RequestUser,
    district?: string,
  ): Promise<BinStats> {
    const query = this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status');

    if (user.role === UserRole.OWNER) {
      query.andWhere('bin.ownerId = :userOwnerId', {
        userOwnerId: user.userId,
      });
    } else if (user.role === UserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        user.district,
      );
      if (clause) {
        query.andWhere(clause.sql, clause.params);
      } else {
        query.andWhere('1 = 0');
      }
    } else if (district && district !== 'all') {
      const statsClause = buildDistrictWhereClause(
        'bin.district',
        'statsDist',
        district,
      );
      if (statsClause) {
        query.andWhere(statsClause.sql, statsClause.params);
      }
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
      const s = bin.status;
      if (!s || s.status === BinStatusEnum.OFFLINE) {
        stats.offline++;
      } else if (s.status === BinStatusEnum.MAINTENANCE) {
        stats.maintenance++;
      } else {
        const warning = bin.warningThreshold ?? DEFAULT_WARNING_THRESHOLD;
        const critical = bin.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;
        const fill = s.fillLevelPct;

        if (
          s.status === BinStatusEnum.FULL ||
          (fill != null && fill >= critical)
        ) {
          stats.full++;
        } else if (
          s.status === BinStatusEnum.WARNING ||
          (fill != null && fill >= warning)
        ) {
          stats.warning++;
        } else {
          stats.available++;
        }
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

    if (user.role === UserRole.OWNER && bin.ownerId !== user.userId) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (user.role === UserRole.SUB_ADMIN) {
      if (!isMatchingDistrict(user.district, bin.district, bin.locationName)) {
        throw new NotFoundException(`Bin with id "${id}" not found`);
      }
    }

    return bin;
  }

  async update(
    id: string,
    dto: UpdateBinDto,
    user?: RequestUser,
  ): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'update smart bin',
      );
      if (user.role === UserRole.SUB_ADMIN && dto.district !== undefined) {
        if (
          dto.district === null ||
          !isMatchingDistrict(user.district, dto.district, dto.locationName)
        ) {
          throw new ForbiddenException(
            `Forbidden: You cannot transfer smart bin to a district outside your designated jurisdiction (${user.district})`,
          );
        }
      }
    }

    if (dto.ownerId) {
      await this.validateOwner(dto.ownerId);
    }

    if (dto.district) {
      dto.district =
        toCanonicalDistrictName(dto.district) || dto.district.trim();
    } else if (dto.locationName && !bin.district) {
      const derived = extractDistrictFromLocation(dto.locationName);
      if (derived) {
        dto.district = toCanonicalDistrictName(derived) || derived.trim();
      }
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

  async updateStatus(
    id: string,
    newStatus: BinStatusEnum,
    user?: RequestUser,
  ): Promise<SmartBin> {
    const bin = await this.findOneById(id);

    if (user) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'change status of smart bin',
      );
    }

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

  async assignOwner(
    binId: string,
    ownerId: string,
    user?: RequestUser,
  ): Promise<SmartBin> {
    await this.validateOwner(ownerId);
    const bin = await this.binRepository.findOne({ where: { id: binId } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'assign owner to smart bin',
      );
    }

    bin.ownerId = ownerId;
    await this.binRepository.save(bin);
    return this.findOneById(binId);
  }

  async remove(id: string, user?: RequestUser): Promise<void> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'delete smart bin',
      );
    }

    await this.binRepository.softDelete(id);
  }

  /**
   * Simulator: Inject fake sensor data + create alert if needed
   * - Ownership / district same as findOneForUser
   * - Refuses MAINTENANCE / OFFLINE bins
   * - Creates sensor_reading + updates bin_statuses
   * - Capacity alerts: bin_warning / bin_full
   * - Battery alerts: battery_low when battery ≤ 15%
   */
  async simulateSensorReading(
    binId: string,
    user: RequestUser,
    fillLevelPct: number,
    batteryPct?: number,
    rssi?: number,
    snr?: number,
  ): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({
      where: { id: binId },
      relations: { status: true },
    });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    if (user.role === UserRole.OWNER && bin.ownerId !== user.userId) {
      throw new NotFoundException(`Bin with id "${binId}" not found`);
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'simulate sensor reading for smart bin',
      );
    }

    const existingStatus = bin.status?.status;
    if (
      existingStatus === BinStatusEnum.OFFLINE ||
      existingStatus === BinStatusEnum.MAINTENANCE
    ) {
      throw new BadRequestException(
        `Cannot simulate a sensor reading while bin is ${existingStatus}. Use PATCH /bins/:id/status to change it first.`,
      );
    }

    const fill = Math.max(0, Math.min(100, Math.round(fillLevelPct)));
    const battery =
      batteryPct != null
        ? Math.max(0, Math.min(100, Math.round(batteryPct)))
        : undefined;
    const rssiValue = rssi ?? undefined;
    const snrValue = snr ?? undefined;

    let newStatus = BinStatusEnum.AVAILABLE;
    if (fill >= bin.criticalThreshold) {
      newStatus = BinStatusEnum.FULL;
    } else if (fill >= bin.warningThreshold) {
      newStatus = BinStatusEnum.WARNING;
    }

    const now = new Date();
    const previousStatus = bin.status?.status;
    const BATTERY_LOW_THRESHOLD = 15;
    type LiveAlertEvent = {
      event: 'alert:created' | 'alert:updated';
      alert: {
        id?: string;
        binId: string;
        type: AlertType;
        severity?: string;
        message: string;
        isResolved: boolean;
        triggeredAt?: string;
        resolvedAt?: string | null;
      };
    };

    const liveAlerts: LiveAlertEvent[] = [];

    try {
      await this.dataSource.transaction(async (manager) => {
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

        if (newStatus === BinStatusEnum.AVAILABLE) {
          const openCapacityAlerts = await manager
            .createQueryBuilder(Alert, 'a')
            .where('a.binId = :binId', { binId })
            .andWhere('a.type IN (:...capacityTypes)', {
              capacityTypes: [AlertType.BIN_WARNING, AlertType.BIN_FULL],
            })
            .andWhere('a.isResolved = false')
            .getMany();

          for (const alertToResolve of openCapacityAlerts) {
            alertToResolve.isResolved = true;
            alertToResolve.resolvedAt = now;
            alertToResolve.resolutionNotes = `Auto-resolved: bin fill level returned to normal (${fill}%).`;
            await manager.save(alertToResolve);
            liveAlerts.push({
              event: 'alert:updated',
              alert: {
                id: alertToResolve.id,
                binId,
                type: alertToResolve.type,
                severity: alertToResolve.severity,
                message: alertToResolve.message,
                isResolved: true,
                resolvedAt: now.toISOString(),
              },
            });
          }
        } else if (
          (newStatus === BinStatusEnum.WARNING ||
            newStatus === BinStatusEnum.FULL) &&
          newStatus !== previousStatus
        ) {
          if (newStatus === BinStatusEnum.FULL) {
            const priorWarningAlerts = await manager
              .createQueryBuilder(Alert, 'a')
              .where('a.binId = :binId', { binId })
              .andWhere('a.type = :warnType', {
                warnType: AlertType.BIN_WARNING,
              })
              .andWhere('a.isResolved = false')
              .getMany();

            for (const warnAlert of priorWarningAlerts) {
              warnAlert.isResolved = true;
              warnAlert.resolvedAt = now;
              warnAlert.resolutionNotes = `Superseded: bin reached critical capacity (${fill}%).`;
              await manager.save(warnAlert);
              liveAlerts.push({
                event: 'alert:updated',
                alert: {
                  id: warnAlert.id,
                  binId,
                  type: warnAlert.type,
                  severity: warnAlert.severity,
                  message: warnAlert.message,
                  isResolved: true,
                  resolvedAt: now.toISOString(),
                },
              });
            }
          }

          const alertType =
            newStatus === BinStatusEnum.FULL
              ? AlertType.BIN_FULL
              : AlertType.BIN_WARNING;
          const message =
            newStatus === BinStatusEnum.FULL
              ? `Bin "${bin.name}" is FULL (${fill}%)`
              : `Bin "${bin.name}" is in WARNING state (${fill}%)`;

          const existingAlert = await manager
            .createQueryBuilder(Alert, 'a')
            .select('a.id')
            .where('a.binId = :binId', { binId })
            .andWhere('a.type = :type', { type: alertType })
            .andWhere('a.isResolved = false')
            .getOne();

          if (!existingAlert) {
            const insertResult = await manager.insert(Alert, {
              binId: binId,
              type: alertType,
              severity: getDefaultSeverityForType(alertType),
              message: message,
              isResolved: false,
              triggeredAt: now,
              resolvedAt: undefined,
            });
            liveAlerts.push({
              event: 'alert:created',
              alert: {
                id: insertResult.identifiers?.[0]?.id as string | undefined,
                binId,
                type: alertType,
                severity: getDefaultSeverityForType(alertType),
                message,
                isResolved: false,
                triggeredAt: now.toISOString(),
              },
            });
          }
        }

        // Battery low alerts
        if (battery !== undefined) {
          if (battery <= BATTERY_LOW_THRESHOLD) {
            const existingBatteryAlert = await manager
              .createQueryBuilder(Alert, 'a')
              .select('a.id')
              .where('a.binId = :binId', { binId })
              .andWhere('a.type = :type', { type: AlertType.BATTERY_LOW })
              .andWhere('a.isResolved = false')
              .getOne();

            if (!existingBatteryAlert) {
              const message = `Bin "${bin.name}" battery is low (${battery}%)`;
              const insertResult = await manager.insert(Alert, {
                binId,
                type: AlertType.BATTERY_LOW,
                severity: getDefaultSeverityForType(AlertType.BATTERY_LOW),
                message,
                isResolved: false,
                triggeredAt: now,
                resolvedAt: undefined,
              });
              liveAlerts.push({
                event: 'alert:created',
                alert: {
                  id: insertResult.identifiers?.[0]?.id as string | undefined,
                  binId,
                  type: AlertType.BATTERY_LOW,
                  severity: getDefaultSeverityForType(AlertType.BATTERY_LOW),
                  message,
                  isResolved: false,
                  triggeredAt: now.toISOString(),
                },
              });
            }
          } else {
            const openBatteryAlerts = await manager
              .createQueryBuilder(Alert, 'a')
              .where('a.binId = :binId', { binId })
              .andWhere('a.type = :type', { type: AlertType.BATTERY_LOW })
              .andWhere('a.isResolved = false')
              .getMany();

            for (const batteryAlert of openBatteryAlerts) {
              batteryAlert.isResolved = true;
              batteryAlert.resolvedAt = now;
              batteryAlert.resolutionNotes = `Auto-resolved: battery recovered to ${battery}%.`;
              await manager.save(batteryAlert);
              liveAlerts.push({
                event: 'alert:updated',
                alert: {
                  id: batteryAlert.id,
                  binId,
                  type: batteryAlert.type,
                  severity: batteryAlert.severity,
                  message: batteryAlert.message,
                  isResolved: true,
                  resolvedAt: now.toISOString(),
                },
              });
            }
          }
        }
      });
    } catch (error) {
      this.handleDbError(error);
    }

    const updatedPayload = {
      binId,
      fillLevelPct: fill,
      batteryPct: battery ?? null,
      status: newStatus,
      recordedAt: now.toISOString(),
      district: bin.district,
    };

    if (bin.ownerId) {
      this.websocketService.emitToOwner(
        bin.ownerId,
        'bin:updated',
        updatedPayload,
      );

      for (const item of liveAlerts) {
        this.websocketService.emitToOwner(bin.ownerId, item.event, item.alert);
      }
    }

    // Broadcast global updates strictly to Super-Admins only
    this.websocketService.emitToSuperAdmins('bin:updated', updatedPayload);
    if (bin.district) {
      this.websocketService.emitToDistrict(
        bin.district,
        'bin:updated',
        updatedPayload,
      );
    }

    for (const item of liveAlerts) {
      this.websocketService.emitToSuperAdmins(item.event, item.alert);
      if (bin.district) {
        this.websocketService.emitToDistrict(
          bin.district,
          item.event,
          item.alert,
        );
      }
    }

    return this.findOneById(binId);
  }
}
