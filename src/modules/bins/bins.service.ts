import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository, DataSource, Like } from 'typeorm';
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

export const DEFAULT_BIN_WARNING_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_BIN_OFFLINE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

@Injectable()
export class BinsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BinsService.name);
  private offlineCheckTimer: NodeJS.Timeout | null = null;
  private isCheckingOfflineBins = false;

  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,

    @InjectRepository(BinStatus)
    private readonly binStatusRepository: Repository<BinStatus>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(Alert)
    private readonly alertRepository: Repository<Alert>,

    private readonly dataSource: DataSource,

    private readonly websocketService: WebsocketService,

    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  onModuleInit() {
    void this.safeCheckOfflineBins();
    this.offlineCheckTimer = setInterval(() => {
      void this.safeCheckOfflineBins();
    }, 30000);
    if (this.offlineCheckTimer?.unref) {
      this.offlineCheckTimer.unref();
    }
  }

  onModuleDestroy() {
    if (this.offlineCheckTimer) {
      clearInterval(this.offlineCheckTimer);
      this.offlineCheckTimer = null;
    }
  }

  /**
   * Safe wrapper around checkOfflineBins for interval/timer execution.
   * Catches errors to prevent unhandled promise rejections that could crash Node.js,
   * and provides a reentrancy guard so slow scans do not overlap.
   */
  async safeCheckOfflineBins(): Promise<void> {
    if (this.isCheckingOfflineBins) {
      this.logger.debug(
        'Skipping periodic bin offline check: previous scan still in progress',
      );
      return;
    }
    this.isCheckingOfflineBins = true;
    try {
      await this.checkOfflineBins();
    } catch (error) {
      this.logger.error(
        `Periodic bin offline check failed: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    } finally {
      this.isCheckingOfflineBins = false;
    }
  }

  /**
   * Inactivity warning timeout in milliseconds (defaults to 15 minutes)
   */
  getWarningTimeoutMs(): number {
    const configTimeoutSec =
      this.configService?.get<number>(
        'BIN_INACTIVITY_WARNING_TIMEOUT_SECONDS',
      ) ||
      this.configService?.get<number>('BIN_WARNING_TIMEOUT_SECONDS') ||
      (process.env.BIN_INACTIVITY_WARNING_TIMEOUT_SECONDS
        ? parseInt(process.env.BIN_INACTIVITY_WARNING_TIMEOUT_SECONDS, 10)
        : undefined);

    if (configTimeoutSec && !isNaN(configTimeoutSec)) {
      return configTimeoutSec * 1000;
    }

    return DEFAULT_BIN_WARNING_TIMEOUT_MS;
  }

  /**
   * Inactivity warning cutoff date (defaults to 15 minutes ago)
   */
  getWarningThreshold(): Date {
    return new Date(Date.now() - this.getWarningTimeoutMs());
  }

  /**
   * Bin offline inactivity timeout in milliseconds (defaults to 30 minutes)
   */
  getOfflineTimeoutMs(): number {
    const configTimeoutSec =
      this.configService?.get<number>('BIN_OFFLINE_TIMEOUT_SECONDS') ||
      this.configService?.get<number>('BIN_OFFLINE_TIMEOUT') ||
      (process.env.BIN_OFFLINE_TIMEOUT_SECONDS
        ? parseInt(process.env.BIN_OFFLINE_TIMEOUT_SECONDS, 10)
        : undefined);

    if (configTimeoutSec && !isNaN(configTimeoutSec)) {
      return configTimeoutSec * 1000;
    }

    const configTimeoutMs =
      this.configService?.get<number>('BIN_OFFLINE_TIMEOUT_MS') ||
      (process.env.BIN_OFFLINE_TIMEOUT_MS
        ? parseInt(process.env.BIN_OFFLINE_TIMEOUT_MS, 10)
        : undefined);

    if (configTimeoutMs && !isNaN(configTimeoutMs)) {
      return configTimeoutMs;
    }

    return DEFAULT_BIN_OFFLINE_TIMEOUT_MS;
  }

  /**
   * Inactivity cutoff date for smart bin offline detection (defaults to 30 minutes ago)
   */
  getOfflineThreshold(): Date {
    return new Date(Date.now() - this.getOfflineTimeoutMs());
  }

  /**
   * Check if a bin is offline based on its status and recorded/created dates (inactive >= 30 minutes)
   */
  isBinOffline(
    status?: BinStatus | null,
    binCreatedAt?: Date,
    cutoff?: Date,
  ): boolean {
    if (status?.status === BinStatusEnum.MAINTENANCE) {
      return false;
    }
    if (status?.status === BinStatusEnum.OFFLINE) {
      return true;
    }
    const threshold = cutoff || this.getOfflineThreshold();
    if (status?.recordedAt) {
      const rec =
        status.recordedAt instanceof Date
          ? status.recordedAt
          : new Date(status.recordedAt);
      if (!isNaN(rec.getTime())) {
        return rec.getTime() < threshold.getTime();
      }
    }
    if (binCreatedAt) {
      const created =
        binCreatedAt instanceof Date ? binCreatedAt : new Date(binCreatedAt);
      if (!isNaN(created.getTime())) {
        return created.getTime() < threshold.getTime();
      }
    }
    return false;
  }

  /**
   * Check if a bin is in the inactivity warning stage (inactive >= 15 minutes and < 30 minutes)
   */
  isBinInactivityWarning(
    status?: BinStatus | null,
    binCreatedAt?: Date,
    warningCutoff?: Date,
    offlineCutoff?: Date,
  ): boolean {
    if (
      status?.status === BinStatusEnum.MAINTENANCE ||
      status?.status === BinStatusEnum.OFFLINE
    ) {
      return false;
    }
    const warnThresh = warningCutoff || this.getWarningThreshold();
    const offThresh = offlineCutoff || this.getOfflineThreshold();

    let lastTime: number | null = null;
    if (status?.recordedAt) {
      const rec =
        status.recordedAt instanceof Date
          ? status.recordedAt
          : new Date(status.recordedAt);
      if (!isNaN(rec.getTime())) {
        lastTime = rec.getTime();
      }
    } else if (binCreatedAt) {
      const created =
        binCreatedAt instanceof Date ? binCreatedAt : new Date(binCreatedAt);
      if (!isNaN(created.getTime())) {
        lastTime = created.getTime();
      }
    }

    if (lastTime !== null) {
      return lastTime < warnThresh.getTime() && lastTime >= offThresh.getTime();
    }
    return false;
  }

  /**
   * Dynamically applies offline state (inactive > 30 minutes) or warning state
   * (inactive > 15 minutes) to a SmartBin object unless bin is in MAINTENANCE mode.
   */
  applyDynamicBinStatus(bin: SmartBin, threshold?: Date): SmartBin {
    if (!bin) return bin;

    if (!bin.status) {
      if (this.isBinOffline(null, bin.createdAt, threshold)) {
        bin.status = {
          binId: bin.id,
          fillLevelPct: 0,
          status: BinStatusEnum.OFFLINE,
          recordedAt: bin.createdAt,
        } as BinStatus;
      } else if (this.isBinInactivityWarning(null, bin.createdAt)) {
        bin.status = {
          binId: bin.id,
          fillLevelPct: 0,
          status: BinStatusEnum.WARNING,
          recordedAt: bin.createdAt,
        } as BinStatus;
      }
      return bin;
    }

    if (bin.status.status === BinStatusEnum.MAINTENANCE) {
      return bin;
    }

    if (this.isBinOffline(bin.status, bin.createdAt, threshold)) {
      bin.status.status = BinStatusEnum.OFFLINE;
    } else if (
      this.isBinInactivityWarning(bin.status, bin.createdAt) &&
      bin.status.status === BinStatusEnum.AVAILABLE
    ) {
      bin.status.status = BinStatusEnum.WARNING;
    }

    return bin;
  }

  /**
   * Resolves the latest telemetry timestamp for a bin:
   * 1. Existing bin.status.recordedAt
   * 2. Latest SensorReading recordedAt
   * 3. Fallback to bin.createdAt
   */
  private async getLatestTelemetryTimestamp(
    bin: SmartBin,
  ): Promise<Date | null> {
    if (bin.status?.recordedAt) {
      const rec =
        bin.status.recordedAt instanceof Date
          ? bin.status.recordedAt
          : new Date(bin.status.recordedAt);
      if (!isNaN(rec.getTime())) {
        return rec;
      }
    }

    if (this.dataSource) {
      try {
        const latestReading = await this.dataSource
          .getRepository(SensorReading)
          .findOne({
            where: { binId: bin.id },
            order: { recordedAt: 'DESC' },
          });
        if (latestReading?.recordedAt) {
          const rec =
            latestReading.recordedAt instanceof Date
              ? latestReading.recordedAt
              : new Date(latestReading.recordedAt);
          if (!isNaN(rec.getTime())) {
            return rec;
          }
        }
      } catch {
        // DataSource or repo might be unavailable in some unit test mocks
      }
    }

    if (bin.createdAt) {
      const created =
        bin.createdAt instanceof Date ? bin.createdAt : new Date(bin.createdAt);
      if (!isNaN(created.getTime())) {
        return created;
      }
    }

    return null;
  }

  /**
   * Scan for smart bins that have not sent telemetry data:
   * - Inactive >= 30 minutes: Marks them OFFLINE and raises BIN_OFFLINE alerts.
   * - Inactive >= 15 minutes: Marks them WARNING and raises BIN_WARNING alerts.
   */
  async checkOfflineBins(): Promise<SmartBin[]> {
    const offlineCutoff = this.getOfflineThreshold();
    const warningCutoff = this.getWarningThreshold();
    const now = new Date();

    // 1. Process Offline Bins (>= 30 mins)
    const staleBins = await this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .leftJoinAndSelect('bin.gateway', 'gateway')
      .where('bin.deletedAt IS NULL')
      .andWhere(
        '(status.status IS NULL OR status.status NOT IN (:...excludedStatuses))',
        {
          excludedStatuses: [BinStatusEnum.OFFLINE, BinStatusEnum.MAINTENANCE],
        },
      )
      .andWhere(
        '((status.recordedAt IS NOT NULL AND status.recordedAt < :offlineCutoff) OR (status.recordedAt IS NULL AND bin.createdAt < :offlineCutoff))',
        { offlineCutoff },
      )
      .getMany();

    const markedOffline: SmartBin[] = [];

    for (const bin of staleBins) {
      let binStatus = bin.status;
      if (!binStatus) {
        // No status row exists yet. Verify the bin is still stale before
        // creating the OFFLINE status record (guarding against concurrent uplinks).
        try {
          const originalTimestamp = await this.getLatestTelemetryTimestamp(bin);
          if (originalTimestamp && originalTimestamp >= offlineCutoff) {
            // A concurrent uplink has already provided fresh telemetry
            continue;
          }
          binStatus = this.binStatusRepository.create({
            binId: bin.id,
            fillLevelPct: 0,
            status: BinStatusEnum.OFFLINE,
            recordedAt: originalTimestamp,
          });
          await this.binStatusRepository.save(binStatus);
        } catch {
          // Another concurrent process created the status
          continue;
        }
      } else {
        // Atomically claim the status transition from non-OFFLINE to OFFLINE.
        // Include the staleness guard (recorded_at < :offlineCutoff) so that a
        // concurrent IoT uplink that refreshed recorded_at after the initial
        // SELECT but before this UPDATE will make affected = 0, preventing a
        // false-offline transition.
        if (typeof this.binStatusRepository.createQueryBuilder === 'function') {
          const updateResult = await this.binStatusRepository
            .createQueryBuilder()
            .update(BinStatus)
            .set({ status: BinStatusEnum.OFFLINE })
            .where('bin_id = :binId', { binId: bin.id })
            .andWhere(
              '(status IS NULL OR status NOT IN (:...excludedStatuses))',
              {
                excludedStatuses: [
                  BinStatusEnum.OFFLINE,
                  BinStatusEnum.MAINTENANCE,
                ],
              },
            )
            // Guard: only transition when telemetry is still stale.
            .andWhere('(recorded_at IS NULL OR recorded_at < :offlineCutoff)', {
              offlineCutoff,
            })
            .returning('*')
            .execute();

          if (
            updateResult?.affected !== undefined &&
            updateResult.affected === 0
          ) {
            // A concurrent uplink refreshed recorded_at (or another scan
            // already claimed the transition); skip this bin.
            continue;
          }
        }

        binStatus.status = BinStatusEnum.OFFLINE;
        if (!binStatus.recordedAt) {
          binStatus.recordedAt = await this.getLatestTelemetryTimestamp(bin);
        }
        await this.binStatusRepository.save(binStatus);
      }
      bin.status = binStatus;

      const updatePayload = {
        binId: bin.id,
        fillLevelPct: binStatus.fillLevelPct,
        batteryPct: binStatus.batteryPct ?? null,
        status: BinStatusEnum.OFFLINE,
        recordedAt: (
          binStatus.recordedAt ??
          bin.createdAt ??
          now
        ).toISOString(),
        district: bin.district,
      };

      if (bin.ownerId) {
        this.websocketService.emitToOwner(
          bin.ownerId,
          'bin:updated',
          updatePayload,
        );
      }
      this.websocketService.emitToSuperAdmins('bin:updated', updatePayload);
      if (bin.district) {
        this.websocketService.emitToDistrict(
          bin.district,
          'bin:updated',
          updatePayload,
        );
      }

      // Check if an unresolved BIN_OFFLINE alert already exists
      const existingAlert = await this.alertRepository.findOne({
        where: {
          binId: bin.id,
          type: AlertType.BIN_OFFLINE,
          isResolved: false,
        },
      });

      // Auto-resolve any existing inactivity warning alert now that bin has transitioned to offline
      const existingWarningAlert = await this.alertRepository.findOne({
        where: {
          binId: bin.id,
          type: AlertType.BIN_WARNING,
          message: Like('%not sent data%'),
          isResolved: false,
        },
      });
      if (existingWarningAlert) {
        existingWarningAlert.isResolved = true;
        existingWarningAlert.resolvedAt = now;
        existingWarningAlert.resolutionNotes =
          'Superseded: bin transitioned to OFFLINE after 30 minutes.';
        await this.alertRepository.save(existingWarningAlert);
      }

      if (!existingAlert) {
        const gatewayInfo =
          bin.gateway && !bin.gateway.isOnline
            ? ` (assigned gateway "${bin.gateway.name}" is offline)`
            : '';
        const timeoutMinutes = Math.round(this.getOfflineTimeoutMs() / 60000);
        const durationText =
          timeoutMinutes >= 60
            ? `${Math.round(timeoutMinutes / 60)} hour(s)`
            : `${timeoutMinutes} minutes`;
        const message = `Bin "${bin.name}" is offline${gatewayInfo} (no data received for over ${durationText}).`;

        const newAlert = this.alertRepository.create({
          binId: bin.id,
          type: AlertType.BIN_OFFLINE,
          severity: getDefaultSeverityForType(AlertType.BIN_OFFLINE),
          message,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: now,
        });

        let savedAlert: Alert | null = null;
        try {
          savedAlert = await this.alertRepository.save(newAlert);
        } catch (err: unknown) {
          const dbErr = err as { code?: string };
          if (dbErr?.code === '23505') {
            // Unique constraint violation (IDX_alerts_unique_active_bin_offline):
            // Another concurrent process created the alert right after our findOne check.
            savedAlert = null;
          } else {
            throw err;
          }
        }

        if (savedAlert) {
          const alertPayload = {
            id: savedAlert.id,
            binId: bin.id,
            type: savedAlert.type,
            severity: savedAlert.severity,
            message: savedAlert.message,
            isResolved: false,
            isAcknowledged: false,
            triggeredAt: now.toISOString(),
          };

          if (bin.ownerId) {
            this.websocketService.emitToOwner(
              bin.ownerId,
              'alert:created',
              alertPayload,
            );
          }
          this.websocketService.emitToSuperAdmins(
            'alert:created',
            alertPayload,
          );
          if (bin.district) {
            this.websocketService.emitToDistrict(
              bin.district,
              'alert:created',
              alertPayload,
            );
          }
        }
      }

      markedOffline.push(bin);
    }

    // 2. Process Inactivity Warning Bins (>= 15 mins and < 30 mins)
    const warningBins = await this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .where('bin.deletedAt IS NULL')
      .andWhere(
        '(status.status IS NULL OR status.status NOT IN (:...excludedStatuses))',
        {
          excludedStatuses: [
            BinStatusEnum.OFFLINE,
            BinStatusEnum.MAINTENANCE,
            BinStatusEnum.FULL,
          ],
        },
      )
      .andWhere(
        '((status.recordedAt IS NOT NULL AND status.recordedAt < :warningCutoff AND status.recordedAt >= :offlineCutoff) OR (status.recordedAt IS NULL AND bin.createdAt < :warningCutoff AND bin.createdAt >= :offlineCutoff))',
        { warningCutoff, offlineCutoff },
      )
      .getMany();

    for (const bin of warningBins) {
      let statusUpdated = false;
      let binStatus = bin.status;
      if (!binStatus) {
        // No status row exists yet. Verify the bin is still stale before
        // creating the WARNING status record (guarding against concurrent uplinks).
        try {
          const originalTimestamp = await this.getLatestTelemetryTimestamp(bin);
          if (originalTimestamp && originalTimestamp >= warningCutoff) {
            // A concurrent uplink has already provided fresh telemetry
            continue;
          }
          binStatus = this.binStatusRepository.create({
            binId: bin.id,
            fillLevelPct: 0,
            status: BinStatusEnum.WARNING,
            recordedAt: originalTimestamp,
          });
          await this.binStatusRepository.save(binStatus);
          statusUpdated = true;
        } catch {
          // Another concurrent process created the status
          continue;
        }
      } else if (binStatus.status === BinStatusEnum.AVAILABLE) {
        // Atomically claim the status transition from AVAILABLE to WARNING.
        // Include the staleness guard (recorded_at < :warningCutoff) so that a
        // concurrent IoT uplink that refreshed recorded_at after the initial
        // SELECT but before this UPDATE will make affected = 0, preventing a
        // false-warning transition that overwrites fresh telemetry.
        if (typeof this.binStatusRepository.createQueryBuilder === 'function') {
          const updateResult = await this.binStatusRepository
            .createQueryBuilder()
            .update(BinStatus)
            .set({ status: BinStatusEnum.WARNING })
            .where('bin_id = :binId', { binId: bin.id })
            .andWhere('status = :availableStatus', {
              availableStatus: BinStatusEnum.AVAILABLE,
            })
            // Guard: only transition when telemetry is still stale.
            .andWhere('(recorded_at IS NULL OR recorded_at < :warningCutoff)', {
              warningCutoff,
            })
            .returning('*')
            .execute();

          if (
            updateResult?.affected !== undefined &&
            updateResult.affected === 0
          ) {
            // A concurrent uplink refreshed recorded_at (or status changed);
            // skip this bin.
            continue;
          }
        }

        binStatus.status = BinStatusEnum.WARNING;
        if (!binStatus.recordedAt) {
          binStatus.recordedAt = await this.getLatestTelemetryTimestamp(bin);
        }
        statusUpdated = true;
      }

      if (statusUpdated) {
        bin.status = binStatus;

        const updatePayload = {
          binId: bin.id,
          fillLevelPct: binStatus.fillLevelPct,
          batteryPct: binStatus.batteryPct ?? null,
          status: BinStatusEnum.WARNING,
          recordedAt: (
            binStatus.recordedAt ??
            bin.createdAt ??
            now
          ).toISOString(),
          district: bin.district,
        };

        if (bin.ownerId) {
          this.websocketService.emitToOwner(
            bin.ownerId,
            'bin:updated',
            updatePayload,
          );
        }
        this.websocketService.emitToSuperAdmins('bin:updated', updatePayload);
        if (bin.district) {
          this.websocketService.emitToDistrict(
            bin.district,
            'bin:updated',
            updatePayload,
          );
        }
      }

      // Check if an unresolved BIN_WARNING inactivity alert already exists
      const existingWarningAlert = await this.alertRepository.findOne({
        where: {
          binId: bin.id,
          type: AlertType.BIN_WARNING,
          message: Like('%not sent data%'),
          isResolved: false,
        },
      });

      if (!existingWarningAlert) {
        const timeoutMinutes = Math.round(this.getWarningTimeoutMs() / 60000);
        const message = `Bin "${bin.name}" has not sent data for over ${timeoutMinutes} minutes (communication delay).`;

        const newAlert = this.alertRepository.create({
          binId: bin.id,
          type: AlertType.BIN_WARNING,
          severity: getDefaultSeverityForType(AlertType.BIN_WARNING),
          message,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: now,
        });

        let savedAlert: Alert | null = null;
        try {
          savedAlert = await this.alertRepository.save(newAlert);
        } catch (err: unknown) {
          const dbErr = err as { code?: string };
          if (dbErr?.code === '23505') {
            // Unique constraint violation (IDX_alerts_unique_active_bin_inactivity_warning):
            // Another concurrent scan created the alert right after our findOne check.
            savedAlert = null;
          } else {
            throw err;
          }
        }

        if (savedAlert) {
          const alertPayload = {
            id: savedAlert.id,
            binId: bin.id,
            type: savedAlert.type,
            severity: savedAlert.severity,
            message: savedAlert.message,
            isResolved: false,
            isAcknowledged: false,
            triggeredAt: now.toISOString(),
          };

          if (bin.ownerId) {
            this.websocketService.emitToOwner(
              bin.ownerId,
              'alert:created',
              alertPayload,
            );
          }
          this.websocketService.emitToSuperAdmins(
            'alert:created',
            alertPayload,
          );
          if (bin.district) {
            this.websocketService.emitToDistrict(
              bin.district,
              'alert:created',
              alertPayload,
            );
          }
        }
      }
    }

    return markedOffline;
  }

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

    const bins = await query.getMany();
    const threshold = this.getOfflineThreshold();
    return bins.map((bin) => this.applyDynamicBinStatus(bin, threshold));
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
    const threshold = this.getOfflineThreshold();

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
      if (s?.status === BinStatusEnum.MAINTENANCE) {
        stats.maintenance++;
      } else if (
        !s ||
        s.status === BinStatusEnum.OFFLINE ||
        this.isBinOffline(s, bin.createdAt, threshold)
      ) {
        stats.offline++;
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
    return this.applyDynamicBinStatus(bin);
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

    if (newStatus !== BinStatusEnum.OFFLINE) {
      const openOfflineAlerts = await this.alertRepository.find({
        where: {
          binId: id,
          type: AlertType.BIN_OFFLINE,
          isResolved: false,
        },
      });

      for (const alert of openOfflineAlerts) {
        alert.isResolved = true;
        alert.resolvedAt = now;
        alert.resolutionNotes = `Auto-resolved: status manually changed to ${newStatus}.`;
        await this.alertRepository.save(alert);

        const alertPayload = {
          id: alert.id,
          binId: id,
          type: alert.type,
          severity: alert.severity,
          message: alert.message,
          isResolved: true,
          resolvedAt: now.toISOString(),
        };

        if (bin.ownerId) {
          this.websocketService.emitToOwner(
            bin.ownerId,
            'alert:updated',
            alertPayload,
          );
        }
        this.websocketService.emitToSuperAdmins('alert:updated', alertPayload);
        if (bin.district) {
          this.websocketService.emitToDistrict(
            bin.district,
            'alert:updated',
            alertPayload,
          );
        }
      }
    }

    const updatedPayload = {
      binId: id,
      fillLevelPct: binStatus.fillLevelPct,
      batteryPct: binStatus.batteryPct ?? null,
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
    }
    this.websocketService.emitToSuperAdmins('bin:updated', updatedPayload);
    if (bin.district) {
      this.websocketService.emitToDistrict(
        bin.district,
        'bin:updated',
        updatedPayload,
      );
    }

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
