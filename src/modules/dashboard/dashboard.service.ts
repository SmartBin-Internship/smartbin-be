import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';

interface ReadingStatsRaw {
  activeSlots?: string | number;
  totalReadings?: string | number;
}

const EXPECTED_HEARTBEAT_INTERVAL_MINUTES = 5;
const SECONDS_PER_HEARTBEAT_SLOT = EXPECTED_HEARTBEAT_INTERVAL_MINUTES * 60;

export interface RequestUser {
  userId: string;
  role: UserRole;
  district?: string | null;
  email?: string;
}

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,

    @InjectRepository(BinStatus)
    private readonly binStatusRepository: Repository<BinStatus>,

    @InjectRepository(Alert)
    private readonly alertRepository: Repository<Alert>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(SensorReading)
    private readonly sensorReadingRepository: Repository<SensorReading>,

    @InjectRepository(Gateway)
    private readonly gatewayRepository: Repository<Gateway>,
  ) {}

  private getSubAdminDistrictFilter(user?: RequestUser): {
    isSubAdmin: boolean;
    failClosed: boolean;
    subAdminDistVariants: string[];
  } {
    if (user?.role === UserRole.SUB_ADMIN) {
      const variants = getCanonicalDistrictVariants(user.district);
      if (variants.length === 0) {
        return { isSubAdmin: true, failClosed: true, subAdminDistVariants: [] };
      }
      return {
        isSubAdmin: true,
        failClosed: false,
        subAdminDistVariants: variants,
      };
    }
    return { isSubAdmin: false, failClosed: false, subAdminDistVariants: [] };
  }

  /**
   * Get high-level KPI metrics for the Admin Dashboard
   */
  async getStats(user?: RequestUser) {
    const { isSubAdmin, failClosed, subAdminDistVariants } =
      this.getSubAdminDistrictFilter(user);

    // Query active SmartBins with status relation (respects soft deletes: deleted_at IS NULL)
    const binQb = this.binRepository
      .createQueryBuilder('bin')
      .select([
        'bin.id',
        'bin.warningThreshold',
        'bin.criticalThreshold',
        'bin.district',
      ])
      .leftJoinAndSelect('bin.status', 'status')
      .where('bin.deletedAt IS NULL');

    if (isSubAdmin) {
      if (failClosed) {
        binQb.andWhere('1 = 0');
      } else {
        binQb.andWhere(
          'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
          { subAdminDistVariants },
        );
      }
    }

    const bins = await binQb.getMany();
    const totalBins = bins.length;

    let availableCount = 0;
    let warningCount = 0;
    let fullCount = 0;
    let offlineCount = 0;
    let maintenanceCount = 0;
    let unprovisionedCount = 0;

    bins.forEach((bin) => {
      const s = bin.status;
      if (!s) {
        unprovisionedCount++;
        return;
      }

      const warningThreshold = bin.warningThreshold ?? 80;
      const criticalThreshold = bin.criticalThreshold ?? 90;

      if (s.status === BinStatusEnum.MAINTENANCE) {
        maintenanceCount++;
      } else if (s.status === BinStatusEnum.OFFLINE) {
        offlineCount++;
      } else if (
        s.status === BinStatusEnum.FULL ||
        s.fillLevelPct >= criticalThreshold
      ) {
        fullCount++;
      } else if (
        s.status === BinStatusEnum.WARNING ||
        s.fillLevelPct >= warningThreshold
      ) {
        warningCount++;
      } else {
        availableCount++;
      }
    });

    const provisionedCount = totalBins - unprovisionedCount;
    offlineCount = Math.min(offlineCount, provisionedCount);
    const onlineCount = Math.max(0, provisionedCount - offlineCount);

    let activeOwners = 0;
    let activeSubAdmins = 0;
    let totalSubAdmins = 0;

    if (isSubAdmin) {
      if (!failClosed) {
        activeOwners = await this.userRepository
          .createQueryBuilder('u')
          .where('u.role = :role AND u.isActive = :isActive', {
            role: UserRole.OWNER,
            isActive: true,
          })
          .andWhere(
            '(LOWER(TRIM(u.district)) IN (:...subAdminDistVariants) OR u.id IN (SELECT DISTINCT b.owner_id FROM smart_bins b WHERE b.deleted_at IS NULL AND LOWER(TRIM(b.district)) IN (:...subAdminDistVariants)))',
            { subAdminDistVariants },
          )
          .getCount();

        activeSubAdmins = await this.userRepository
          .createQueryBuilder('u')
          .where('u.role = :role AND u.isActive = :isActive', {
            role: UserRole.SUB_ADMIN,
            isActive: true,
          })
          .andWhere('LOWER(TRIM(u.district)) IN (:...subAdminDistVariants)', {
            subAdminDistVariants,
          })
          .getCount();

        totalSubAdmins = await this.userRepository
          .createQueryBuilder('u')
          .where('u.role = :role', { role: UserRole.SUB_ADMIN })
          .andWhere('LOWER(TRIM(u.district)) IN (:...subAdminDistVariants)', {
            subAdminDistVariants,
          })
          .getCount();
      }
    } else {
      activeOwners = await this.userRepository.count({
        where: { role: UserRole.OWNER, isActive: true },
      });

      activeSubAdmins = await this.userRepository.count({
        where: { role: UserRole.SUB_ADMIN, isActive: true },
      });

      totalSubAdmins = await this.userRepository.count({
        where: { role: UserRole.SUB_ADMIN },
      });
    }

    const alertQb = this.alertRepository
      .createQueryBuilder('alert')
      .innerJoin('alert.bin', 'bin')
      .where('alert.isResolved = :isResolved', { isResolved: false })
      .andWhere('bin.deletedAt IS NULL');

    if (isSubAdmin) {
      if (failClosed) {
        alertQb.andWhere('1 = 0');
      } else {
        alertQb.andWhere(
          'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
          { subAdminDistVariants },
        );
      }
    }

    const activeAlerts = await alertQb.getCount();

    const onlinePercentage =
      totalBins > 0 ? ((onlineCount / totalBins) * 100).toFixed(1) : null;

    // Extract statuses belonging exclusively to active, non-deleted SmartBins
    const statuses = bins
      .map((b) => b.status)
      .filter((s): s is BinStatus => s !== null && s !== undefined);

    // Compute separate RSSI and SNR signal metrics
    const rssiStatuses = statuses.filter(
      (s) => s.rssi !== null && s.rssi !== undefined,
    );
    const snrStatuses = statuses.filter(
      (s) => s.snr !== null && s.snr !== undefined,
    );

    const avgRssi =
      rssiStatuses.length > 0
        ? Math.round(
            rssiStatuses.reduce((acc, s) => acc + Number(s.rssi), 0) /
              rssiStatuses.length,
          )
        : null;

    const avgSnr =
      snrStatuses.length > 0
        ? Number(
            (
              snrStatuses.reduce((acc, s) => acc + Number(s.snr), 0) /
              snrStatuses.length
            ).toFixed(1),
          )
        : null;

    const rssiAvg = avgRssi !== null ? `${avgRssi} dBm` : null;
    const snrAvg = avgSnr !== null ? `${avgSnr} dB` : null;
    const signalAvg = rssiAvg ?? (snrAvg ? `${avgSnr} dB` : 'unavailable');

    let totalGateways = 0;
    if (isSubAdmin) {
      if (!failClosed) {
        totalGateways = await this.gatewayRepository
          .createQueryBuilder('g')
          .where('g.deletedAt IS NULL')
          .andWhere('LOWER(TRIM(g.district)) IN (:...subAdminDistVariants)', {
            subAdminDistVariants,
          })
          .getCount();
      }
    } else {
      totalGateways = await this.gatewayRepository.count();
    }

    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

    const expectedSlotsQb = this.binRepository
      .createQueryBuilder('bin')
      .innerJoin('bin.status', 'binStatus')
      .select(
        `COALESCE(SUM(
          GREATEST(0,
            FLOOR(EXTRACT(EPOCH FROM LEAST(:now, NOW())) / ${SECONDS_PER_HEARTBEAT_SLOT})
            - FLOOR(EXTRACT(EPOCH FROM GREATEST(:sevenDaysAgo, COALESCE(
                LEAST(
                  (SELECT MIN(sr.recorded_at) FROM sensor_readings sr WHERE sr.bin_id = "bin"."id"),
                  "binStatus"."recorded_at"
                ),
                (SELECT MIN(sr.recorded_at) FROM sensor_readings sr WHERE sr.bin_id = "bin"."id"),
                "binStatus"."recorded_at"
              ))) / ${SECONDS_PER_HEARTBEAT_SLOT})
            + 1
          )
        ), 0)`,
        'expectedSlots',
      )
      .where('bin.deleted_at IS NULL')
      .andWhere(
        `COALESCE(
          LEAST(
            (SELECT MIN(sr.recorded_at) FROM sensor_readings sr WHERE sr.bin_id = "bin"."id"),
            "binStatus"."recorded_at"
          ),
          (SELECT MIN(sr.recorded_at) FROM sensor_readings sr WHERE sr.bin_id = "bin"."id"),
          "binStatus"."recorded_at"
        ) IS NOT NULL`,
      );

    if (isSubAdmin) {
      if (failClosed) {
        expectedSlotsQb.andWhere('1 = 0');
      } else {
        expectedSlotsQb.andWhere(
          'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
          { subAdminDistVariants },
        );
      }
    }

    const expectedSlotsRaw = await expectedSlotsQb
      .setParameters({
        sevenDaysAgo: sevenDaysAgo.toISOString(),
        now: now.toISOString(),
      })
      .getRawOne<{ expectedSlots?: string | number }>();

    const totalExpectedSlots = Math.max(
      0,
      Number(expectedSlotsRaw?.expectedSlots || 0),
    );

    const rawReadingStatsQb = this.sensorReadingRepository
      .createQueryBuilder('sr')
      .innerJoin('sr.bin', 'bin', 'bin.deleted_at IS NULL')
      .innerJoin('bin.status', 'binStatus')
      .select(
        `COUNT(DISTINCT CONCAT(sr.bin_id, '_', FLOOR(EXTRACT(EPOCH FROM sr.recorded_at) / ${SECONDS_PER_HEARTBEAT_SLOT})))`,
        'activeSlots',
      )
      .addSelect('COUNT(sr.id)', 'totalReadings')
      .where('sr.recorded_at >= :sevenDaysAgo AND sr.recorded_at <= :now', {
        sevenDaysAgo: sevenDaysAgo.toISOString(),
        now: now.toISOString(),
      });

    if (isSubAdmin) {
      if (failClosed) {
        rawReadingStatsQb.andWhere('1 = 0');
      } else {
        rawReadingStatsQb.andWhere(
          'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
          { subAdminDistVariants },
        );
      }
    }

    const rawReadingStats =
      await rawReadingStatsQb.getRawOne<ReadingStatsRaw>();

    const totalActiveSlots = Number(rawReadingStats?.activeSlots || 0);

    let systemUptime: string | null = null;
    if (totalExpectedSlots > 0) {
      const uptimeVal = (totalActiveSlots / totalExpectedSlots) * 100;
      systemUptime = `${Math.min(100, Number(uptimeVal.toFixed(1)))}%`;
    }

    return {
      totalBins,
      onlineCount,
      offlineCount,
      maintenanceCount,
      unprovisionedCount,
      availableCount,
      warningCount,
      fullCount,
      activeOwners,
      activeSubAdmins,
      totalSubAdmins,
      activeAlerts,
      totalGateways,
      signalAvg,
      rssiAvg,
      snrAvg,
      systemUptime,
      onlinePercentage:
        onlinePercentage !== null ? `${onlinePercentage}%` : 'N/A',
    };
  }

  // Add this private method to DashboardService:
  private deriveBinStatus(
    status: BinStatus,
    bin: SmartBin,
  ):
    | 'maintenance'
    | 'offline'
    | 'full'
    | 'warning'
    | 'available'
    | 'unprovisioned' {
    const warningThreshold = bin.warningThreshold ?? 80;
    const criticalThreshold = bin.criticalThreshold ?? 90;

    if (status.status === BinStatusEnum.MAINTENANCE) return 'maintenance';
    if (status.status === BinStatusEnum.OFFLINE) return 'offline';
    if (
      status.status === BinStatusEnum.FULL ||
      status.fillLevelPct >= criticalThreshold
    )
      return 'full';
    if (
      status.status === BinStatusEnum.WARNING ||
      status.fillLevelPct >= warningThreshold
    )
      return 'warning';
    return 'available';
  }

  /**
   * Get map coordinates and current status for all active SmartBins
   */
  async getMapBins(user?: RequestUser) {
    const { isSubAdmin, failClosed, subAdminDistVariants } =
      this.getSubAdminDistrictFilter(user);

    const qb = this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .leftJoinAndSelect('bin.gateway', 'gateway')
      .where('bin.deletedAt IS NULL');

    if (isSubAdmin) {
      if (failClosed) {
        qb.andWhere('1 = 0');
      } else {
        qb.andWhere('LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)', {
          subAdminDistVariants,
        });
      }
    }

    const bins = await qb.getMany();

    return bins.map((bin) => ({
      id: bin.id,
      deviceEui: bin.deviceEui,
      name: bin.name,
      locationName: bin.locationName || 'Unspecified Location',
      district: bin.district || bin.gateway?.district || null,
      gatewayId: bin.gatewayId || null,
      gatewayName: bin.gateway ? bin.gateway.name : null,
      latitude: bin.latitude != null ? Number(bin.latitude) : null,
      longitude: bin.longitude != null ? Number(bin.longitude) : null,
      fillLevelPct: bin.status ? bin.status.fillLevelPct : null,
      batteryPct: bin.status ? bin.status.batteryPct : null,
      status: bin.status
        ? this.deriveBinStatus(bin.status, bin)
        : 'unprovisioned',
      recordedAt: bin.status ? bin.status.recordedAt : null,
    }));
  }

  /**
   * Get active alerts for non-deleted bins for dashboard sidebar
   */
  async getActiveAlerts(limit = 10, user?: RequestUser) {
    const { isSubAdmin, failClosed, subAdminDistVariants } =
      this.getSubAdminDistrictFilter(user);

    const qb = this.alertRepository
      .createQueryBuilder('alert')
      .innerJoinAndSelect('alert.bin', 'bin')
      .leftJoinAndSelect('bin.gateway', 'gateway')
      .where('alert.isResolved = :isResolved', { isResolved: false })
      .andWhere('bin.deletedAt IS NULL');

    if (isSubAdmin) {
      if (failClosed) {
        qb.andWhere('1 = 0');
      } else {
        qb.andWhere('LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)', {
          subAdminDistVariants,
        });
      }
    }

    const alerts = await qb
      .orderBy('alert.triggeredAt', 'DESC')
      .take(limit)
      .getMany();

    return alerts.map((alert) => ({
      id: alert.id,
      binId: alert.binId,
      binName: alert.bin ? alert.bin.name : 'Unknown Bin',
      locationName: alert.bin
        ? alert.bin.locationName || 'Unknown Location'
        : 'Unknown Location',
      district: alert.bin
        ? alert.bin.district || alert.bin.gateway?.district || null
        : null,
      gatewayId: alert.bin ? alert.bin.gatewayId || null : null,
      type: alert.type,
      message: alert.message,
      triggeredAt: alert.triggeredAt,
    }));
  }

  /**
   * Get recent activity logs for dashboard sidebar.
   * Queries alerts independently of getActiveAlerts (without filtering isResolved)
   * to ensure resolved events remain present in recent activities.
   */
  async getRecentActivities(limit = 10, user?: RequestUser) {
    const { isSubAdmin, failClosed, subAdminDistVariants } =
      this.getSubAdminDistrictFilter(user);

    const qb = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin', 'bin.deleted_at IS NULL');

    if (isSubAdmin) {
      if (failClosed) {
        qb.andWhere('1 = 0');
      } else {
        qb.andWhere('LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)', {
          subAdminDistVariants,
        });
      }
    }

    const recentAlerts = await qb
      .orderBy('alert.triggeredAt', 'DESC')
      .take(limit)
      .getMany();

    return recentAlerts.map((alert) => ({
      id: alert.id,
      title: `${alert.bin ? alert.bin.name : 'Unknown Bin'} ${alert.type.replace('_', ' ').toUpperCase()}`,
      description: alert.message,
      time: alert.triggeredAt,
      type: alert.type,
      isResolved: alert.isResolved,
    }));
  }

  /**
   * Get historical analytics and telemetry metrics for Admin Dashboard
   * Aggregates real persisted sensor readings, users, bins, and alerts from database for active bins
   */
  async getAnalytics(range?: string, user?: RequestUser) {
    const { isSubAdmin, failClosed, subAdminDistVariants } =
      this.getSubAdminDistrictFilter(user);

    const now = new Date();
    const normalizedRange = (range || 'today').toLowerCase().trim();

    const telemetryTraffic: {
      time: string;
      packets: number;
      gatewayLoadPct: number | null;
    }[] = [];

    let totalGateways = 0;
    if (isSubAdmin) {
      if (!failClosed) {
        totalGateways = await this.gatewayRepository
          .createQueryBuilder('g')
          .where('g.deletedAt IS NULL')
          .andWhere('LOWER(TRIM(g.district)) IN (:...subAdminDistVariants)', {
            subAdminDistVariants,
          })
          .getCount();
      }
    } else {
      totalGateways = await this.gatewayRepository.count();
    }

    if (normalizedRange === '7d') {
      const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const startDate = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
      startDate.setUTCHours(0, 0, 0, 0);

      const rawTrafficQb = this.sensorReadingRepository
        .createQueryBuilder('reading')
        .innerJoin('reading.bin', 'bin', 'bin.deleted_at IS NULL')
        .select(
          `TO_CHAR(reading.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
          'dayKey',
        )
        .addSelect('COUNT(reading.id)', 'count')
        .where(
          'reading.recorded_at >= :startDate AND reading.recorded_at <= :now',
          {
            startDate: startDate.toISOString(),
            now: now.toISOString(),
          },
        );

      if (isSubAdmin) {
        if (failClosed) {
          rawTrafficQb.andWhere('1 = 0');
        } else {
          rawTrafficQb.andWhere(
            'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
            { subAdminDistVariants },
          );
        }
      }

      const rawTraffic = await rawTrafficQb
        .groupBy(
          `TO_CHAR(reading.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        )
        .getRawMany<{ dayKey: string; count: string | number }>();

      const trafficMap = new Map<string, number>();
      rawTraffic.forEach((row) => {
        trafficMap.set(row.dayKey, Number(row.count || 0));
      });

      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const key = `${yyyy}-${mm}-${dd}`;
        const label = `${dayNames[d.getUTCDay()]} (${dd})`;
        const packets = trafficMap.get(key) || 0;
        const gatewayLoadPct =
          totalGateways > 0
            ? Math.min(100, Math.round((packets / (totalGateways * 150)) * 100))
            : null;

        telemetryTraffic.push({
          time: label,
          packets,
          gatewayLoadPct,
        });
      }
    } else if (normalizedRange === '30d') {
      const startDate = new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000);
      startDate.setUTCHours(0, 0, 0, 0);

      const rawTrafficQb = this.sensorReadingRepository
        .createQueryBuilder('reading')
        .innerJoin('reading.bin', 'bin', 'bin.deleted_at IS NULL')
        .select(
          `TO_CHAR(reading.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
          'dayKey',
        )
        .addSelect('COUNT(reading.id)', 'count')
        .where(
          'reading.recorded_at >= :startDate AND reading.recorded_at <= :now',
          {
            startDate: startDate.toISOString(),
            now: now.toISOString(),
          },
        );

      if (isSubAdmin) {
        if (failClosed) {
          rawTrafficQb.andWhere('1 = 0');
        } else {
          rawTrafficQb.andWhere(
            'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
            { subAdminDistVariants },
          );
        }
      }

      const rawTraffic = await rawTrafficQb
        .groupBy(
          `TO_CHAR(reading.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        )
        .getRawMany<{ dayKey: string; count: string | number }>();

      const trafficMap = new Map<string, number>();
      rawTraffic.forEach((row) => {
        trafficMap.set(row.dayKey, Number(row.count || 0));
      });

      for (let i = 6; i >= 0; i--) {
        const daysAgo = Math.round(i * 4.8);
        const d = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        const key = `${yyyy}-${mm}-${dd}`;
        const label = `${mm}/${dd}`;
        const packets = trafficMap.get(key) || 0;
        const gatewayLoadPct =
          totalGateways > 0
            ? Math.min(100, Math.round((packets / (totalGateways * 150)) * 100))
            : null;

        telemetryTraffic.push({
          time: label,
          packets,
          gatewayLoadPct,
        });
      }
    } else {
      // 1. 24-Hour Telemetry Volume (Aggregated from real SensorReadings over 4-hour windows using 1 grouped DB query)
      const todayStart = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate(),
          0,
          0,
          0,
          0,
        ),
      );

      const todayEnd = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate(),
          23,
          59,
          59,
          999,
        ),
      );

      const rawTrafficQb = this.sensorReadingRepository
        .createQueryBuilder('reading')
        .innerJoin('reading.bin', 'bin', 'bin.deleted_at IS NULL')
        .select(
          `FLOOR(EXTRACT(HOUR FROM reading.recorded_at AT TIME ZONE 'UTC') / 4)`,
          'bucket',
        )
        .addSelect('COUNT(reading.id)', 'count')
        .where(
          'reading.recorded_at >= :todayStart AND reading.recorded_at <= :todayEnd',
          {
            todayStart: todayStart.toISOString(),
            todayEnd: todayEnd.toISOString(),
          },
        );

      if (isSubAdmin) {
        if (failClosed) {
          rawTrafficQb.andWhere('1 = 0');
        } else {
          rawTrafficQb.andWhere(
            'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
            { subAdminDistVariants },
          );
        }
      }

      const rawTraffic = await rawTrafficQb
        .groupBy(
          `FLOOR(EXTRACT(HOUR FROM reading.recorded_at AT TIME ZONE 'UTC') / 4)`,
        )
        .getRawMany<{ bucket: string | number; count: string | number }>();

      const trafficMap = new Map<number, number>();
      rawTraffic.forEach((row) => {
        trafficMap.set(Number(row.bucket), Number(row.count || 0));
      });

      const timeIntervals = [0, 4, 8, 12, 16, 20, 24];

      for (let i = 0; i < timeIntervals.length - 1; i++) {
        const startHour = timeIntervals[i];
        const packets = trafficMap.get(i) || 0;
        const gatewayLoadPct =
          totalGateways > 0
            ? Math.min(100, Math.round((packets / (totalGateways * 50)) * 100))
            : null;
        const timeLabel = `${startHour.toString().padStart(2, '0')}:00`;

        telemetryTraffic.push({
          time: timeLabel,
          packets,
          gatewayLoadPct,
        });
      }
    }

    // 2. 6-Month Platform Growth (historical snapshot — includes deactivated owners & soft-deleted bins)
    // To accurately represent historical growth, we fetch records and evaluate each record's lifecycle at each month end:
    //   - Bins: included if created_at <= monthEnd AND (not deleted OR deleted_at > monthEnd)
    //   - Owners: included if created_at <= monthEnd (cumulative creations)
    const monthNames = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec',
    ];

    let allOwners: User[] = [];
    if (isSubAdmin) {
      if (!failClosed) {
        allOwners = await this.userRepository
          .createQueryBuilder('u')
          .where('u.role = :role', { role: UserRole.OWNER })
          .andWhere(
            '(LOWER(TRIM(u.district)) IN (:...subAdminDistVariants) OR u.id IN (SELECT DISTINCT b.owner_id FROM smart_bins b WHERE LOWER(TRIM(b.district)) IN (:...subAdminDistVariants)))',
            { subAdminDistVariants },
          )
          .getMany();
      }
    } else {
      allOwners = await this.userRepository.find({
        where: { role: UserRole.OWNER },
      });
    }

    let allBins: SmartBin[] = [];
    if (isSubAdmin) {
      if (!failClosed) {
        allBins = await this.binRepository
          .createQueryBuilder('bin')
          .withDeleted()
          .leftJoinAndSelect('bin.status', 'status')
          .where('LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)', {
            subAdminDistVariants,
          })
          .getMany();
      }
    } else {
      allBins = await this.binRepository.find({
        withDeleted: true,
        relations: { status: true },
      });
    }

    const platformGrowth: { month: string; owners: number; devices: number }[] =
      [];

    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();

    for (let i = 5; i >= 0; i--) {
      const monthStart = new Date(Date.UTC(currentYear, currentMonth - i, 1));
      const monthEnd = new Date(
        Date.UTC(
          monthStart.getUTCFullYear(),
          monthStart.getUTCMonth() + 1,
          0,
          23,
          59,
          59,
          999,
        ),
      );

      const monthEndMs = monthEnd.getTime();

      // Count all OWNER-role users created on or before this month's end
      const ownersCount = allOwners.filter((u) => {
        const createdMs =
          u.createdAt instanceof Date
            ? u.createdAt.getTime()
            : new Date(u.createdAt).getTime();
        return createdMs <= monthEndMs;
      }).length;

      // Count bins that existed at this month's end:
      // created before monthEnd AND (never deleted OR deleted after monthEnd)
      const devicesCount = allBins.filter((b) => {
        const createdMs =
          b.createdAt instanceof Date
            ? b.createdAt.getTime()
            : new Date(b.createdAt).getTime();
        if (createdMs > monthEndMs) return false;

        if (b.deletedAt) {
          const deletedMs =
            b.deletedAt instanceof Date
              ? b.deletedAt.getTime()
              : new Date(b.deletedAt).getTime();
          return deletedMs > monthEndMs;
        }
        return true;
      }).length;

      platformGrowth.push({
        month: monthNames[monthStart.getUTCMonth()],
        owners: ownersCount,
        devices: devicesCount,
      });
    }

    // 3. 7-Day Network Uptime & Gateway Stability (Aggregated via grouped DB query + in-memory slot prorating)
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    const sevenDaysStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - 6,
        0,
        0,
        0,
        0,
      ),
    );

    const rawDailyStatsQb = this.sensorReadingRepository
      .createQueryBuilder('sr')
      .innerJoin('sr.bin', 'bin', 'bin.deleted_at IS NULL')
      .innerJoin('bin.status', 'binStatus')
      .select(
        `TO_CHAR(sr.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
        'dayDate',
      )
      .addSelect(
        `COUNT(DISTINCT CONCAT(sr.bin_id, '_', FLOOR(EXTRACT(EPOCH FROM sr.recorded_at) / ${SECONDS_PER_HEARTBEAT_SLOT})))`,
        'activeSlots',
      )
      .addSelect('COUNT(sr.id)', 'totalReadings')
      .addSelect('AVG(sr.rssi)', 'avgRssi')
      .addSelect('AVG(sr.snr)', 'avgSnr')
      .where('sr.recorded_at >= :sevenDaysStart AND sr.recorded_at <= :now', {
        sevenDaysStart: sevenDaysStart.toISOString(),
        now: now.toISOString(),
      });

    if (isSubAdmin) {
      if (failClosed) {
        rawDailyStatsQb.andWhere('1 = 0');
      } else {
        rawDailyStatsQb.andWhere(
          'LOWER(TRIM(bin.district)) IN (:...subAdminDistVariants)',
          { subAdminDistVariants },
        );
      }
    }

    const rawDailyStats = await rawDailyStatsQb
      .groupBy(`TO_CHAR(sr.recorded_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`)
      .getRawMany<{
        dayDate: string;
        activeSlots?: string | number;
        totalReadings?: string | number;
        avgRssi?: string | number | null;
        avgSnr?: string | number | null;
      }>();

    const dailyMap = new Map<
      string,
      {
        activeSlots: number;
        totalReadings: number;
        avgRssi: number | null;
        avgSnr: number | null;
      }
    >();

    rawDailyStats.forEach((row) => {
      dailyMap.set(row.dayDate, {
        activeSlots: Number(row.activeSlots || 0),
        totalReadings: Number(row.totalReadings || 0),
        avgRssi: row.avgRssi != null ? Number(row.avgRssi) : null,
        avgSnr: row.avgSnr != null ? Number(row.avgSnr) : null,
      });
    });

    // For network uptime, we only care about currently active (non-deleted) bins
    const activeBins = allBins.filter((b) => b.deletedAt == null);

    const provisionedBinIds = activeBins
      .filter((b) => b.status != null)
      .map((b) => b.id);
    const firstReadings =
      provisionedBinIds.length > 0
        ? await this.sensorReadingRepository
            .createQueryBuilder('sr')
            .select('sr.bin_id', 'binId')
            .addSelect('MIN(sr.recorded_at)', 'firstReadingAt')
            .where('sr.bin_id IN (:...binIds)', { binIds: provisionedBinIds })
            .groupBy('sr.bin_id')
            .getRawMany<{ binId: string; firstReadingAt: Date | string }>()
        : [];

    const firstReadingMap = new Map<string, number>();
    firstReadings?.forEach((r) => {
      if (r.firstReadingAt) {
        firstReadingMap.set(
          r.binId,
          r.firstReadingAt instanceof Date
            ? r.firstReadingAt.getTime()
            : new Date(r.firstReadingAt).getTime(),
        );
      }
    });

    const networkUptime: {
      day: string;
      uptimePct: number | null;
      signalAvg: number | null;
      rssiAvg: number | null;
      snrAvg: number | null;
    }[] = [];

    for (let i = 6; i >= 0; i--) {
      const dayStart = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate() - i,
          0,
          0,
          0,
          0,
        ),
      );

      const dayEnd =
        i === 0
          ? now
          : new Date(
              Date.UTC(
                dayStart.getUTCFullYear(),
                dayStart.getUTCMonth(),
                dayStart.getUTCDate() + 1,
                0,
                0,
                0,
                0,
              ),
            );

      const startMs = dayStart.getTime();
      const endMs = dayEnd.getTime();
      const nowMs = now.getTime();

      let expectedSlotsForDay = 0;
      const provisionedBins = activeBins.filter((bin) => bin.status != null);
      provisionedBins.forEach((bin) => {
        const firstReadingMs = firstReadingMap.get(bin.id);
        const statusRecordedMs = bin.status?.recordedAt
          ? bin.status.recordedAt instanceof Date
            ? bin.status.recordedAt.getTime()
            : new Date(bin.status.recordedAt).getTime()
          : null;

        const activeTimestamps = [firstReadingMs, statusRecordedMs].filter(
          (ts): ts is number => ts != null && !isNaN(ts),
        );
        // Skip bins with no telemetry timestamps — avoids treating bin.createdAt as activation time
        if (activeTimestamps.length === 0) return;
        const activeStartMs = Math.min(...activeTimestamps);

        if (activeStartMs < endMs && activeStartMs < nowMs) {
          const effectiveStart = Math.max(startMs, activeStartMs);
          const effectiveEnd = Math.min(endMs, nowMs);
          if (effectiveEnd > effectiveStart) {
            const startBucket = Math.floor(
              effectiveStart / 1000 / SECONDS_PER_HEARTBEAT_SLOT,
            );
            const endBucketTs = i > 0 ? effectiveEnd - 1 : effectiveEnd;
            const endBucket = Math.floor(
              endBucketTs / 1000 / SECONDS_PER_HEARTBEAT_SLOT,
            );
            expectedSlotsForDay += endBucket - startBucket + 1;
          }
        }
      });

      const utcYear = dayStart.getUTCFullYear();
      const utcMonth = String(dayStart.getUTCMonth() + 1).padStart(2, '0');
      const utcDayNum = String(dayStart.getUTCDate()).padStart(2, '0');
      const bucketKey = `${utcYear}-${utcMonth}-${utcDayNum}`;

      const dayLabel = dayNames[dayStart.getUTCDay()];

      const stats = dailyMap.get(bucketKey);

      const daySlots = stats?.activeSlots || 0;

      let uptimePct: number | null = null;
      if (expectedSlotsForDay > 0) {
        uptimePct = Number(
          Math.min(100, (daySlots / expectedSlotsForDay) * 100).toFixed(1),
        );
      }

      const rssiAvg = stats?.avgRssi != null ? Math.round(stats.avgRssi) : null;
      const snrAvg =
        stats?.avgSnr != null ? Number(stats.avgSnr.toFixed(1)) : null;
      const signalAvg = rssiAvg ?? (snrAvg != null ? Math.round(snrAvg) : null);

      networkUptime.push({
        day: dayLabel,
        uptimePct,
        signalAvg,
        rssiAvg,
        snrAvg,
      });
    }

    return {
      telemetryTraffic,
      platformGrowth,
      networkUptime,
    };
  }
}
