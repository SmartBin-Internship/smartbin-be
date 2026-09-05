import { Injectable, BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Readable } from 'stream';
import { AnalyticsFilterDto, DateRange } from './dto/analytics-filter.dto';
import { ExportFormat } from './dto/export-report.dto';
import { UserRole } from '../users/entities/user.entity';
import { WASTE_ESTIMATION } from '../../common/constants/waste-metrics.constant';
import { toCanonicalDistrictId } from '../../common/utils/district-jurisdiction.util';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface DateIntervals {
  currentStart: Date;
  currentEnd: Date;
  prevStart: Date;
  prevEnd: Date;
  durationDays: number;
}

interface RawBinStatusStats {
  total_bins?: string | number | null;
  available_count?: string | number | null;
  warning_count?: string | number | null;
  full_count?: string | number | null;
  offline_count?: string | number | null;
  maintenance_count?: string | number | null;
  avg_fill_level?: string | number | null;
}

interface RawGatewayStats {
  total_gateways?: string | number | null;
  online_gateways?: string | number | null;
  offline_gateways?: string | number | null;
}

interface RawUserStats {
  total_owners?: string | number | null;
  active_owners?: string | number | null;
  total_collectors?: string | number | null;
  active_collectors?: string | number | null;
}

interface RawWasteTripsResult {
  total_kg?: string | number | null;
  total_trips?: string | number | null;
}

interface RawAlertsResult {
  total_alerts?: string | number | null;
  resolved_alerts?: string | number | null;
  active_alerts?: string | number | null;
  critical_alerts?: string | number | null;
  overflows_prevented?: string | number | null;
  avg_response_mins?: string | number | null;
}

interface RawBinDistributionResult {
  total_bins?: string | number | null;
  fill_0_25?: string | number | null;
  fill_26_50?: string | number | null;
  fill_51_75?: string | number | null;
  fill_76_100?: string | number | null;
  battery_high?: string | number | null;
  battery_medium?: string | number | null;
  battery_low?: string | number | null;
  status_available?: string | number | null;
  status_warning?: string | number | null;
  status_full?: string | number | null;
  status_offline?: string | number | null;
  status_maintenance?: string | number | null;
}

interface RawTopBinResult {
  id: string;
  name: string;
  device_eui: string;
  location_name: string | null;
  current_fill_level?: string | number | null;
  battery_pct?: string | number | null;
  status?: string | null;
  pickups_count?: string | number | null;
  total_kg_collected?: string | number | null;
}

interface RawGatewayUsageResult {
  id: string;
  eui: string;
  name: string;
  location_name: string | null;
  is_online: boolean;
  last_seen_at: Date | null;
  connected_bins_count?: string | number | null;
  active_bins_count?: string | number | null;
}

interface RawTelemetryStatsResult {
  total_readings?: string | number | null;
  total_packets?: string | number | null;
  avg_rssi?: string | number | null;
  avg_snr?: string | number | null;
}

interface RawOwnerAnalyticsResult {
  owner_id: string;
  owner_name: string;
  owner_email: string;
  owner_phone?: string | null;
  owner_location?: string | null;
  is_active: boolean;
  registered_at: Date;
  total_bins?: string | number | null;
  online_bins?: string | number | null;
  offline_bins?: string | number | null;
  alerting_bins?: string | number | null;
  avg_fill_level?: string | number | null;
  total_pickups?: string | number | null;
  total_waste_kg?: string | number | null;
  active_alerts?: string | number | null;
  last_collection_at?: Date | null;
}

interface RawPerformanceAlertsResult {
  total_alerts?: string | number | null;
  resolved_alerts?: string | number | null;
  total_overflow_alerts?: string | number | null;
  overflows_prevented?: string | number | null;
  avg_response_mins?: string | number | null;
  critical_total?: string | number | null;
  critical_resolved?: string | number | null;
  high_total?: string | number | null;
  high_resolved?: string | number | null;
  medium_total?: string | number | null;
  medium_resolved?: string | number | null;
  low_total?: string | number | null;
  low_resolved?: string | number | null;
}

interface RawCollectionEfficiencyResult {
  total_collections?: string | number | null;
  avg_fill_before?: string | number | null;
  optimal_collections?: string | number | null;
  standard_collections?: string | number | null;
  premature_collections?: string | number | null;
}

interface RawDailyTrendResult {
  day_date: string;
  avg_fill?: string | number | null;
  pickup_count?: string | number | null;
}

interface RawDistrictResult {
  district: string;
  total_bins?: string | number | null;
  avg_fill_level?: string | number | null;
  total_pickups?: string | number | null;
}

@Injectable()
export class AnalyticsService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * Resolves effective owner ID based on caller role:
   * - OWNER role: strictly constrained to caller's own user ID.
   * - SUPER_ADMIN role: can query all or filter by any specified ownerId.
   */
  public getEffectiveOwnerId(
    filter: AnalyticsFilterDto,
    user?: RequestUser,
  ): string | undefined {
    if (!user) {
      return filter.ownerId;
    }
    if (user.role === UserRole.OWNER) {
      return user.userId;
    }
    return filter.ownerId;
  }

  /**
   * Resolves effective district based on caller role:
   * - SUB_ADMIN role: strictly constrained to assigned user.district.
   *   Fails closed (failClosed: true) if no district is assigned.
   * - SUPER_ADMIN & OWNER roles: can query all or filter by client-specified filter.district.
   */
  public getEffectiveDistrict(
    filter: AnalyticsFilterDto,
    user?: RequestUser,
  ): { district?: string; failClosed: boolean } {
    if (user?.role === UserRole.SUB_ADMIN) {
      if (!user.district || !user.district.trim()) {
        return { failClosed: true };
      }
      return { district: user.district.trim(), failClosed: false };
    }
    if (filter.district && filter.district.trim()) {
      return { district: filter.district.trim(), failClosed: false };
    }
    return { failClosed: false };
  }

  /**
   * 1. VIEW PLATFORM STATISTICS
   * Aggregates platform-wide metrics (bins, gateways, users, waste, alerts) with comparison trends.
   * Scoped to the caller when invoked by an OWNER.
   */
  async getPlatformStats(filterDto: AnalyticsFilterDto, user?: RequestUser) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd, prevStart, prevEnd } =
      this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return {
        period: {
          startDate: currentStart.toISOString(),
          endDate: currentEnd.toISOString(),
          durationDays: Math.max(
            1,
            Math.round(
              (currentEnd.getTime() - currentStart.getTime()) /
                (1000 * 60 * 60 * 24),
            ),
          ),
        },
        smartBins: {
          total: 0,
          available: 0,
          warning: 0,
          full: 0,
          offline: 0,
          maintenance: 0,
          avgFillLevelPct: 0,
        },
        gateways: {
          total: 0,
          online: 0,
          offline: 0,
          onlineRatePct: 0,
          gatewayList: [],
        },
        users: {
          totalOwners: 0,
          activeOwners: 0,
          totalCollectors: 0,
          activeCollectors: 0,
        },
        wasteAndOperations: {
          totalWasteKg: 0,
          totalWasteTons: 0,
          wasteTrendPct: 0,
          collectionTrips: 0,
          tripsTrendPct: 0,
          overflowsPrevented: 0,
          overflowsTrendPct: 0,
          avgResponseTimeMins: 0,
          responseDiffMins: 0,
        },
        alerts: {
          total: 0,
          resolved: 0,
          active: 0,
          critical: 0,
          resolutionRatePct: 0,
          avgResponseTimeMins: 0,
        },
      };
    }

    // Query 1: SmartBins status distribution
    const binParams: (string | Date)[] = [];
    let binWhere = 'WHERE b.deleted_at IS NULL';
    if (effectiveDistrict) {
      binParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${binParams.length}`;
      binWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      binParams.push(effectiveOwnerId);
      binWhere += ` AND b.owner_id = $${binParams.length}`;
    }

    const binStatusQuery = `
      SELECT
        COUNT(b.id)::int AS total_bins,
        COALESCE(SUM(CASE WHEN COALESCE(bs.status::text, CASE WHEN bs.fill_level_pct >= b.critical_threshold THEN 'full' WHEN bs.fill_level_pct >= b.warning_threshold THEN 'warning' ELSE 'available' END) = 'available' THEN 1 ELSE 0 END), 0)::int AS available_count,
        COALESCE(SUM(CASE WHEN COALESCE(bs.status::text, CASE WHEN bs.fill_level_pct >= b.critical_threshold THEN 'full' WHEN bs.fill_level_pct >= b.warning_threshold THEN 'warning' ELSE 'available' END) = 'warning' THEN 1 ELSE 0 END), 0)::int AS warning_count,
        COALESCE(SUM(CASE WHEN COALESCE(bs.status::text, CASE WHEN bs.fill_level_pct >= b.critical_threshold THEN 'full' WHEN bs.fill_level_pct >= b.warning_threshold THEN 'warning' ELSE 'available' END) = 'full' THEN 1 ELSE 0 END), 0)::int AS full_count,
        COALESCE(SUM(CASE WHEN bs.status::text = 'offline' THEN 1 ELSE 0 END), 0)::int AS offline_count,
        COALESCE(SUM(CASE WHEN bs.status::text = 'maintenance' THEN 1 ELSE 0 END), 0)::int AS maintenance_count,
        COALESCE(ROUND(AVG(bs.fill_level_pct)), 0)::int AS avg_fill_level
      FROM smart_bins b
      LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
      ${binWhere}
    `;

    // Query 2: Gateways status summary
    const gwParams: (string | Date)[] = [];
    let gwWhere = 'WHERE g.deleted_at IS NULL';
    if (failClosed) {
      gwWhere += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      gwParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${gwParams.length}`;
      gwWhere += ` AND LOWER(TRIM(g.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      gwParams.push(effectiveOwnerId);
      gwWhere += ` AND g.id IN (SELECT DISTINCT gateway_id FROM smart_bins WHERE owner_id = $${gwParams.length} AND deleted_at IS NULL AND gateway_id IS NOT NULL)`;
    }

    const gatewayQuery = `
      SELECT
        COUNT(g.id)::int AS total_gateways,
        COALESCE(SUM(CASE WHEN g.is_online = true THEN 1 ELSE 0 END), 0)::int AS online_gateways,
        COALESCE(SUM(CASE WHEN g.is_online = false THEN 1 ELSE 0 END), 0)::int AS offline_gateways
      FROM gateways g
      ${gwWhere}
    `;

    // Query 3: Users summary (Owners & Collectors)
    const userParams: (string | Date)[] = [];
    let userQuery = `
      SELECT
        COALESCE(SUM(CASE WHEN u.role = 'owner' THEN 1 ELSE 0 END), 0)::int AS total_owners,
        COALESCE(SUM(CASE WHEN u.role = 'owner' AND u.is_active = true THEN 1 ELSE 0 END), 0)::int AS active_owners,
        COALESCE(SUM(CASE WHEN u.role = 'collector' THEN 1 ELSE 0 END), 0)::int AS total_collectors,
        COALESCE(SUM(CASE WHEN u.role = 'collector' AND u.is_active = true THEN 1 ELSE 0 END), 0)::int AS active_collectors
      FROM users u
    `;
    if (failClosed) {
      userQuery += ' WHERE 1 = 0';
    } else if (effectiveOwnerId) {
      userParams.push(effectiveOwnerId);
      userQuery = `
        SELECT
          COUNT(u.id)::int AS total_owners,
          COALESCE(SUM(CASE WHEN u.is_active = true THEN 1 ELSE 0 END), 0)::int AS active_owners,
          0::int AS total_collectors,
          0::int AS active_collectors
        FROM users u
        WHERE u.id = $1 AND u.role = 'owner'
      `;
    } else if (effectiveDistrict) {
      userParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      userQuery += ' WHERE LOWER(TRIM(u.district)) = $1';
    }

    // Waste and Trips helper
    const buildWasteTripsQuery = (start: Date, end: Date) => {
      const p: (Date | string)[] = [start, end];
      let where = 'WHERE cl.collected_at BETWEEN $1 AND $2';
      if (failClosed) {
        where += ' AND 1 = 0';
      } else if (effectiveDistrict) {
        p.push(toCanonicalDistrictId(effectiveDistrict)!);
        const dIdx = `$${p.length}`;
        where += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
      }
      if (effectiveOwnerId) {
        p.push(effectiveOwnerId);
        where += ` AND b.owner_id = $${p.length}`;
      }
      const q = `
        SELECT
          -- Waste mass estimated using standard MSW density & nominal 120L bin capacity (21.6 kg full)
          COALESCE(SUM(${WASTE_ESTIMATION.NOMINAL_BIN_CAPACITY_KG} * (cl.fill_level_before / 100.0)), 0) AS total_kg,
          COUNT(cl.id)::int AS total_trips
        FROM collection_logs cl
        LEFT JOIN smart_bins b ON b.id = cl.bin_id
        ${where}
      `;
      return { q, p };
    };

    // Alerts helper
    const buildAlertsQuery = (start: Date, end: Date) => {
      const p: (Date | string)[] = [start, end];
      let where = 'WHERE a.triggered_at BETWEEN $1 AND $2';
      if (failClosed) {
        where += ' AND 1 = 0';
      } else if (effectiveDistrict) {
        p.push(toCanonicalDistrictId(effectiveDistrict)!);
        const dIdx = `$${p.length}`;
        where += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
      }
      if (effectiveOwnerId) {
        p.push(effectiveOwnerId);
        where += ` AND b.owner_id = $${p.length}`;
      }
      const q = `
        SELECT
          COUNT(a.id)::int AS total_alerts,
          COALESCE(SUM(CASE WHEN a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS resolved_alerts,
          COALESCE(SUM(CASE WHEN a.is_resolved = false THEN 1 ELSE 0 END), 0)::int AS active_alerts,
          COALESCE(SUM(CASE WHEN a.severity = 'critical' OR a.type = 'bin_full' THEN 1 ELSE 0 END), 0)::int AS critical_alerts,
          COALESCE(SUM(CASE WHEN a.is_resolved = true AND a.type IN ('bin_warning', 'bin_full') THEN 1 ELSE 0 END), 0)::int AS overflows_prevented,
          COALESCE(ROUND(AVG(CASE WHEN a.is_resolved = true AND a.resolved_at IS NOT NULL AND a.resolved_at >= a.triggered_at THEN EXTRACT(EPOCH FROM (a.resolved_at - a.triggered_at)) / 60 ELSE NULL END)), 0)::int AS avg_response_mins
        FROM alerts a
        LEFT JOIN smart_bins b ON b.id = a.bin_id
        ${where}
      `;
      return { q, p };
    };

    const currWT = buildWasteTripsQuery(currentStart, currentEnd);
    const prevWT = buildWasteTripsQuery(prevStart, prevEnd);
    const currA = buildAlertsQuery(currentStart, currentEnd);
    const prevA = buildAlertsQuery(prevStart, prevEnd);

    const [
      binStatsRaw,
      gatewayStatsRaw,
      userStatsRaw,
      currWasteTrips,
      prevWasteTrips,
      currAlerts,
      prevAlerts,
    ] = await Promise.all([
      this.dataSource.query<RawBinStatusStats[]>(binStatusQuery, binParams),
      this.dataSource.query<RawGatewayStats[]>(gatewayQuery, gwParams),
      this.dataSource.query<RawUserStats[]>(userQuery, userParams),
      this.dataSource.query<RawWasteTripsResult[]>(currWT.q, currWT.p),
      this.dataSource.query<RawWasteTripsResult[]>(prevWT.q, prevWT.p),
      this.dataSource.query<RawAlertsResult[]>(currA.q, currA.p),
      this.dataSource.query<RawAlertsResult[]>(prevA.q, prevA.p),
    ]);

    const binStats = binStatsRaw[0] || {};
    const gwStats = gatewayStatsRaw[0] || {};
    const usrStats = userStatsRaw[0] || {};
    const currentWasteRow = currWasteTrips[0] || {};
    const prevWasteRow = prevWasteTrips[0] || {};
    const currentAlertRow = currAlerts[0] || {};
    const prevAlertRow = prevAlerts[0] || {};

    const totalBins = Number(binStats.total_bins || 0);
    const totalGateways = Number(gwStats.total_gateways || 0);
    const onlineGateways = Number(gwStats.online_gateways || 0);
    const offlineGateways = Number(gwStats.offline_gateways || 0);
    const gatewayOnlineRate =
      totalGateways > 0
        ? Number(((onlineGateways / totalGateways) * 100).toFixed(1))
        : 0;

    const currTotalKg = Number(currentWasteRow.total_kg || 0);
    const prevTotalKg = Number(prevWasteRow.total_kg || 0);
    const currTons = Number((currTotalKg / 1000).toFixed(2));
    const prevTons = Number((prevTotalKg / 1000).toFixed(2));
    const wasteTrend = this.calculatePercentageChange(currTons, prevTons);

    const currTrips = Number(currentWasteRow.total_trips || 0);
    const prevTrips = Number(prevWasteRow.total_trips || 0);
    const tripsTrend = this.calculatePercentageChange(currTrips, prevTrips);

    const overflowsPrevented = Number(currentAlertRow.overflows_prevented || 0);
    const prevOverflows = Number(prevAlertRow.overflows_prevented || 0);
    const overflowTrend = this.calculatePercentageChange(
      overflowsPrevented,
      prevOverflows,
    );

    const avgResponseTimeMins = Number(currentAlertRow.avg_response_mins || 0);
    const prevResponseTimeMins = Number(prevAlertRow.avg_response_mins || 0);
    const responseDiffMins = avgResponseTimeMins - prevResponseTimeMins;

    const totalAlertsCount = Number(currentAlertRow.total_alerts || 0);
    const resolvedAlertsCount = Number(currentAlertRow.resolved_alerts || 0);
    const alertResolutionRate =
      totalAlertsCount > 0
        ? Number(((resolvedAlertsCount / totalAlertsCount) * 100).toFixed(1))
        : 100;

    return {
      period: {
        range: filterDto.range || DateRange.SEVEN_DAYS,
        startDate: currentStart.toISOString(),
        endDate: currentEnd.toISOString(),
      },
      smartBins: {
        total: totalBins,
        available: Number(binStats.available_count || 0),
        warning: Number(binStats.warning_count || 0),
        full: Number(binStats.full_count || 0),
        offline: Number(binStats.offline_count || 0),
        maintenance: Number(binStats.maintenance_count || 0),
        avgFillLevelPct: Number(binStats.avg_fill_level || 0),
      },
      gateways: {
        total: totalGateways,
        online: onlineGateways,
        offline: offlineGateways,
        onlineRatePct: gatewayOnlineRate,
      },
      users: {
        totalOwners: Number(usrStats.total_owners || 0),
        activeOwners: Number(usrStats.active_owners || 0),
        totalCollectors: Number(usrStats.total_collectors || 0),
        activeCollectors: Number(usrStats.active_collectors || 0),
      },
      wasteAndOperations: {
        totalWasteKg: currTotalKg,
        totalWasteTons: currTons,
        wasteTrendPct: wasteTrend,
        collectionTrips: currTrips,
        tripsTrendPct: tripsTrend,
        overflowsPrevented,
        overflowsTrendPct: overflowTrend,
        avgResponseTimeMins,
        responseDiffMins,
      },
      alerts: {
        total: totalAlertsCount,
        resolved: resolvedAlertsCount,
        active: Number(currentAlertRow.active_alerts || 0),
        critical: Number(currentAlertRow.critical_alerts || 0),
        resolutionRatePct: alertResolutionRate,
      },
    };
  }

  /**
   * 2. MONITOR SMARTBIN AND GATEWAY USAGE
   * Provides detailed operational usage, fill level distributions, battery health, and telemetry activity.
   * Scoped to the caller when invoked by an OWNER.
   */
  async getDeviceUsage(filterDto: AnalyticsFilterDto, user?: RequestUser) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd } = this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return {
        smartBins: {
          total: 0,
          fillLevelDistribution: {
            low_0_25: 0,
            moderate_26_50: 0,
            elevated_51_75: 0,
            critical_76_100: 0,
          },
          batteryHealthDistribution: {
            high_above_80: 0,
            medium_20_to_80: 0,
            low_below_20: 0,
          },
          statusDistribution: {
            available: 0,
            warning: 0,
            full: 0,
            offline: 0,
            maintenance: 0,
          },
          topUtilizedBins: [],
          binsList: [],
        },
        gateways: {
          total: 0,
          online: 0,
          offline: 0,
          onlineRatePct: 0,
          avgBinsPerGateway: 0,
          maxBinsConnected: 0,
          gatewayList: [],
        },
        telemetryQuality: {
          totalPackets: 0,
          avgRssi: 0,
          avgSnr: 0,
        },
        telemetry: {
          totalReadings: 0,
          avgRssi: 0,
          avgSnr: 0,
        },
      };
    }

    // Distribution
    const distParams: (string | Date)[] = [];
    let distWhere = 'WHERE b.deleted_at IS NULL';
    if (effectiveDistrict) {
      distParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${distParams.length}`;
      distWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      distParams.push(effectiveOwnerId);
      distWhere += ` AND b.owner_id = $${distParams.length}`;
    }

    const binDistributionQuery = `
      SELECT
        COUNT(b.id)::int AS total_bins,
        COALESCE(SUM(CASE WHEN COALESCE(bs.fill_level_pct, 0) BETWEEN 0 AND 25 THEN 1 ELSE 0 END), 0)::int AS fill_0_25,
        COALESCE(SUM(CASE WHEN bs.fill_level_pct > 25 AND bs.fill_level_pct <= 50 THEN 1 ELSE 0 END), 0)::int AS fill_26_50,
        COALESCE(SUM(CASE WHEN bs.fill_level_pct > 50 AND bs.fill_level_pct <= 75 THEN 1 ELSE 0 END), 0)::int AS fill_51_75,
        COALESCE(SUM(CASE WHEN bs.fill_level_pct > 75 THEN 1 ELSE 0 END), 0)::int AS fill_76_100,
        COALESCE(SUM(CASE WHEN COALESCE(bs.battery_pct, 100) >= 80 THEN 1 ELSE 0 END), 0)::int AS battery_high,
        COALESCE(SUM(CASE WHEN bs.battery_pct >= 20 AND bs.battery_pct < 80 THEN 1 ELSE 0 END), 0)::int AS battery_medium,
        COALESCE(SUM(CASE WHEN bs.battery_pct < 20 THEN 1 ELSE 0 END), 0)::int AS battery_low,
        COALESCE(SUM(CASE WHEN bs.status = 'available' THEN 1 ELSE 0 END), 0)::int AS status_available,
        COALESCE(SUM(CASE WHEN bs.status = 'warning' THEN 1 ELSE 0 END), 0)::int AS status_warning,
        COALESCE(SUM(CASE WHEN bs.status = 'full' THEN 1 ELSE 0 END), 0)::int AS status_full,
        COALESCE(SUM(CASE WHEN bs.status = 'offline' THEN 1 ELSE 0 END), 0)::int AS status_offline,
        COALESCE(SUM(CASE WHEN bs.status = 'maintenance' THEN 1 ELSE 0 END), 0)::int AS status_maintenance
      FROM smart_bins b
      LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
      ${distWhere}
    `;

    // Top Bins
    const topBinsParams: (string | Date)[] = [currentStart, currentEnd];
    let topBinsWhere = 'WHERE b.deleted_at IS NULL';
    if (failClosed) {
      topBinsWhere += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      topBinsParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${topBinsParams.length}`;
      topBinsWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      topBinsParams.push(effectiveOwnerId);
      topBinsWhere += ` AND b.owner_id = $${topBinsParams.length}`;
    }

    const topBinsQuery = `
      SELECT
        b.id,
        b.name,
        b.device_eui,
        b.location_name,
        COALESCE(bs.fill_level_pct, 0)::int AS current_fill_level,
        COALESCE(bs.battery_pct, 0)::int AS battery_pct,
        COALESCE(bs.status, 'available') AS status,
        COUNT(cl.id)::int AS pickups_count,
        COALESCE(SUM(${WASTE_ESTIMATION.NOMINAL_BIN_CAPACITY_KG} * (cl.fill_level_before / 100.0)), 0)::numeric(10,1) AS total_kg_collected
      FROM smart_bins b
      LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
      LEFT JOIN collection_logs cl ON cl.bin_id = b.id AND cl.collected_at BETWEEN $1 AND $2
      ${topBinsWhere}
      GROUP BY b.id, b.name, b.device_eui, b.location_name, bs.fill_level_pct, bs.battery_pct, bs.status
      ORDER BY pickups_count DESC, total_kg_collected DESC, current_fill_level DESC
      LIMIT 10
    `;

    // Gateways
    const gwParams: (string | Date)[] = [];
    let gwWhere = 'WHERE g.deleted_at IS NULL';
    let binJoinCondition = 'ON b.gateway_id = g.id AND b.deleted_at IS NULL';
    if (failClosed) {
      gwWhere += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      gwParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${gwParams.length}`;
      gwWhere += ` AND LOWER(TRIM(g.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      gwParams.push(effectiveOwnerId);
      const ownerParamIdx = `$${gwParams.length}`;
      gwWhere += ` AND g.id IN (SELECT DISTINCT gateway_id FROM smart_bins WHERE owner_id = ${ownerParamIdx} AND deleted_at IS NULL AND gateway_id IS NOT NULL)`;
      binJoinCondition += ` AND b.owner_id = ${ownerParamIdx}`;
    }

    const gatewayUsageQuery = `
      SELECT
        g.id,
        g.eui,
        g.name,
        g.location_name,
        g.is_online,
        g.last_seen_at,
        COUNT(b.id)::int AS connected_bins_count,
        COALESCE(SUM(CASE WHEN bs.status != 'offline' AND bs.status != 'maintenance' THEN 1 ELSE 0 END), 0)::int AS active_bins_count
      FROM gateways g
      LEFT JOIN smart_bins b ${binJoinCondition}
      LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
      ${gwWhere}
      GROUP BY g.id, g.eui, g.name, g.location_name, g.is_online, g.last_seen_at
      ORDER BY connected_bins_count DESC, g.is_online DESC
    `;

    // Telemetry
    const telemetryParams: (string | Date)[] = [currentStart, currentEnd];
    let telemWhere = 'WHERE sr.recorded_at BETWEEN $1 AND $2';
    if (failClosed) {
      telemWhere += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      telemetryParams.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${telemetryParams.length}`;
      telemWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
    }
    if (effectiveOwnerId) {
      telemetryParams.push(effectiveOwnerId);
      telemWhere += ` AND b.owner_id = $${telemetryParams.length}`;
    }

    const telemetryStatsQuery = `
      SELECT
        COUNT(sr.id)::int AS total_readings,
        COALESCE(ROUND(AVG(sr.rssi)), 0)::int AS avg_rssi,
        COALESCE(ROUND(AVG(sr.snr), 1), 0)::numeric(5,1) AS avg_snr
      FROM sensor_readings sr
      LEFT JOIN smart_bins b ON b.id = sr.bin_id
      ${telemWhere}
    `;

    const [distributionRaw, topBinsRaw, gatewaysRaw, telemetryRaw] =
      await Promise.all([
        this.dataSource.query<RawBinDistributionResult[]>(
          binDistributionQuery,
          distParams,
        ),
        this.dataSource.query<RawTopBinResult[]>(topBinsQuery, topBinsParams),
        this.dataSource.query<RawGatewayUsageResult[]>(
          gatewayUsageQuery,
          gwParams,
        ),
        this.dataSource.query<RawTelemetryStatsResult[]>(
          telemetryStatsQuery,
          telemetryParams,
        ),
      ]);

    const dist = distributionRaw?.[0] || {};
    const telemetry = telemetryRaw?.[0] || {};

    const totalGateways = gatewaysRaw.length;
    const onlineGateways = gatewaysRaw.filter((g) => g.is_online).length;
    const totalConnectedBins = gatewaysRaw.reduce(
      (acc, g) => acc + Number(g.connected_bins_count || 0),
      0,
    );
    const avgBinsPerGateway =
      totalGateways > 0
        ? Number((totalConnectedBins / totalGateways).toFixed(1))
        : 0;
    const maxBinsConnected = gatewaysRaw.reduce(
      (max, g) => Math.max(max, Number(g.connected_bins_count || 0)),
      0,
    );

    return {
      smartBins: {
        total: Number(dist.total_bins || 0),
        fillLevelDistribution: {
          low_0_25: Number(dist.fill_0_25 || 0),
          moderate_26_50: Number(dist.fill_26_50 || 0),
          elevated_51_75: Number(dist.fill_51_75 || 0),
          critical_76_100: Number(dist.fill_76_100 || 0),
        },
        batteryHealthDistribution: {
          high_above_80: Number(dist.battery_high || 0),
          medium_20_to_80: Number(dist.battery_medium || 0),
          low_below_20: Number(dist.battery_low || 0),
        },
        statusDistribution: {
          available: Number(dist.status_available || 0),
          warning: Number(dist.status_warning || 0),
          full: Number(dist.status_full || 0),
          offline: Number(dist.status_offline || 0),
          maintenance: Number(dist.status_maintenance || 0),
        },
        topUtilizedBins: topBinsRaw.map((b) => ({
          id: b.id,
          name: b.name,
          deviceEui: b.device_eui,
          location: b.location_name || 'N/A',
          currentFillPct: Number(b.current_fill_level || 0),
          batteryPct: Number(b.battery_pct || 0),
          status: b.status || 'available',
          pickupsCount: Number(b.pickups_count || 0),
          totalKgCollected: Number(b.total_kg_collected || 0),
        })),
      },
      gateways: {
        total: totalGateways,
        online: onlineGateways,
        offline: totalGateways - onlineGateways,
        onlineRatePct:
          totalGateways > 0
            ? Number(((onlineGateways / totalGateways) * 100).toFixed(1))
            : 0,
        avgBinsPerGateway,
        maxBinsConnected,
        gatewayList: gatewaysRaw.map((g) => ({
          id: g.id,
          eui: g.eui,
          name: g.name,
          location: g.location_name || 'N/A',
          isOnline: Boolean(g.is_online),
          lastSeenAt: g.last_seen_at,
          connectedBinsCount: Number(g.connected_bins_count || 0),
          activeBinsCount: Number(g.active_bins_count || 0),
        })),
      },
      telemetryQuality: {
        totalPackets: Number(telemetry.total_readings || 0),
        avgRssi: Number(telemetry.avg_rssi || 0),
        avgSnr: Number(telemetry.avg_snr || 0),
      },
      telemetry: {
        totalReadings: Number(telemetry.total_readings || 0),
        avgRssi: Number(telemetry.avg_rssi || 0),
        avgSnr: Number(telemetry.avg_snr || 0),
      },
    };
  }

  /**
   * 3. VIEW OWNER STATISTICS
   * Provides aggregate owner stats and detailed per-owner breakdown.
   * If caller is OWNER, strictly restricts output to the caller's own details and metrics.
   */
  async getOwnerAnalytics(filterDto: AnalyticsFilterDto, user?: RequestUser) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd } = this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return {
        summary: {
          totalOwners: 0,
          activeOwners: 0,
          inactiveOwners: 0,
          totalBinsManaged: 0,
          avgBinsPerOwner: 0,
          totalWasteCollectedKg: 0,
          totalWasteCollectedTons: 0,
          avgWastePerOwnerTons: 0,
        },
        owners: [],
      };
    }

    const params: (Date | string)[] = [currentStart, currentEnd];
    let where = "WHERE u.role = 'owner'";

    if (failClosed) {
      where += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      params.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${params.length}`;
      where += ` AND (LOWER(TRIM(u.district)) = ${dIdx} OR LOWER(TRIM(ba.district)) = ${dIdx})`;
    }

    if (effectiveOwnerId) {
      params.push(effectiveOwnerId);
      where += ` AND u.id = $${params.length}`;
    }

    const ownerAnalyticsQuery = `
      WITH bin_agg AS (
        SELECT
          b.id AS bin_id,
          b.owner_id,
          b.district,
          b.location_name,
          bs.status,
          bs.fill_level_pct,
          COALESCE(cl_agg.total_pickups, 0)::int AS total_pickups,
          COALESCE(cl_agg.total_waste_kg, 0)::numeric(10,1) AS total_waste_kg,
          cl_agg.last_collection_at,
          COALESCE(a_agg.active_alerts, 0)::int AS active_alerts
        FROM smart_bins b
        LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
        LEFT JOIN (
          SELECT
            cl.bin_id,
            COUNT(cl.id)::int AS total_pickups,
            COALESCE(SUM(${WASTE_ESTIMATION.NOMINAL_BIN_CAPACITY_KG} * (cl.fill_level_before / 100.0)), 0)::numeric(10,1) AS total_waste_kg,
            MAX(cl.collected_at) AS last_collection_at
          FROM collection_logs cl
          WHERE cl.collected_at BETWEEN $1 AND $2
          GROUP BY cl.bin_id
        ) cl_agg ON cl_agg.bin_id = b.id
        LEFT JOIN (
          SELECT
            a.bin_id,
            COUNT(a.id)::int AS active_alerts
          FROM alerts a
          WHERE a.is_resolved = false
          GROUP BY a.bin_id
        ) a_agg ON a_agg.bin_id = b.id
        WHERE b.deleted_at IS NULL
      )
      SELECT
        u.id AS owner_id,
        u.name AS owner_name,
        u.email AS owner_email,
        u.phone AS owner_phone,
        u.location AS owner_location,
        u.is_active AS is_active,
        u.created_at AS registered_at,
        COUNT(ba.bin_id)::int AS total_bins,
        COALESCE(SUM(CASE WHEN ba.bin_id IS NOT NULL AND ba.status != 'offline' AND ba.status != 'maintenance' THEN 1 ELSE 0 END), 0)::int AS online_bins,
        COALESCE(SUM(CASE WHEN ba.status = 'offline' THEN 1 ELSE 0 END), 0)::int AS offline_bins,
        COALESCE(SUM(CASE WHEN ba.bin_id IS NOT NULL AND (ba.status IN ('warning', 'full') OR ba.fill_level_pct >= 80) THEN 1 ELSE 0 END), 0)::int AS alerting_bins,
        COALESCE(ROUND(AVG(ba.fill_level_pct)), 0)::int AS avg_fill_level,
        COALESCE(SUM(ba.total_pickups), 0)::int AS total_pickups,
        COALESCE(SUM(ba.total_waste_kg), 0)::numeric(10,1) AS total_waste_kg,
        COALESCE(SUM(ba.active_alerts), 0)::int AS active_alerts,
        MAX(ba.last_collection_at) AS last_collection_at
      FROM users u
      LEFT JOIN bin_agg ba ON ba.owner_id = u.id
      ${where}
      GROUP BY u.id, u.name, u.email, u.phone, u.location, u.is_active, u.created_at
      ORDER BY total_bins DESC, total_waste_kg DESC
    `;

    const ownerRows = await this.dataSource.query<RawOwnerAnalyticsResult[]>(
      ownerAnalyticsQuery,
      params,
    );

    const totalOwners = ownerRows.length;
    const activeOwners = ownerRows.filter((o) => o.is_active).length;
    const totalBinsManaged = ownerRows.reduce(
      (acc, o) => acc + Number(o.total_bins || 0),
      0,
    );
    const totalWasteCollectedKg = ownerRows.reduce(
      (acc, o) => acc + Number(o.total_waste_kg || 0),
      0,
    );
    const avgBinsPerOwner =
      totalOwners > 0 ? Number((totalBinsManaged / totalOwners).toFixed(1)) : 0;
    const avgWastePerOwnerTons =
      totalOwners > 0
        ? Number((totalWasteCollectedKg / 1000 / totalOwners).toFixed(2))
        : 0;

    return {
      summary: {
        totalOwners,
        activeOwners,
        inactiveOwners: totalOwners - activeOwners,
        totalBinsManaged,
        avgBinsPerOwner,
        totalWasteCollectedKg,
        totalWasteCollectedTons: Number(
          (totalWasteCollectedKg / 1000).toFixed(2),
        ),
        avgWastePerOwnerTons,
      },
      owners: ownerRows.map((o) => {
        const wasteKg = Number(o.total_waste_kg || 0);
        return {
          ownerId: o.owner_id,
          name: o.owner_name,
          email: o.owner_email,
          phone: o.owner_phone || 'N/A',
          location: o.owner_location || 'N/A',
          isActive: Boolean(o.is_active),
          registeredAt: o.registered_at,
          totalBins: Number(o.total_bins || 0),
          onlineBins: Number(o.online_bins || 0),
          offlineBins: Number(o.offline_bins || 0),
          alertingBins: Number(o.alerting_bins || 0),
          avgFillLevelPct: Number(o.avg_fill_level || 0),
          totalPickups: Number(o.total_pickups || 0),
          totalWasteKg: wasteKg,
          totalWasteTons: Number((wasteKg / 1000).toFixed(2)),
          activeAlertsCount: Number(o.active_alerts || 0),
          lastCollectionAt: o.last_collection_at || null,
        };
      }),
    };
  }

  /**
   * 4. ANALYZE PLATFORM PERFORMANCE
   * Evaluates SLA metrics, MTTR, collection efficiency, alert resolution rates, and telemetry health.
   * Scoped to the caller when invoked by an OWNER.
   */
  async getPlatformPerformance(
    filterDto: AnalyticsFilterDto,
    user?: RequestUser,
  ) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd, prevStart, prevEnd } =
      this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return {
        overflowPrevention: {
          overflowsPrevented: 0,
          totalOverflowAlerts: 0,
          trendPct: 0,
          overflowsTrendPct: 0,
          efficiencyRatePct: 0,
        },
        responseTime: {
          avgResponseTimeMins: 0,
          prevResponseTimeMins: 0,
          diffMins: 0,
          status: 'Faster than previous period',
        },
        alertResolution: {
          totalAlerts: 0,
          resolvedAlerts: 0,
          resolutionRatePct: 0,
          bySeverity: {
            critical: { total: 0, resolved: 0 },
            high: { total: 0, resolved: 0 },
            medium: { total: 0, resolved: 0 },
            low: { total: 0, resolved: 0 },
          },
        },
        collectionEfficiency: {
          totalCollections: 0,
          avgFillBeforePct: 0,
          optimalPickups: 0,
          standardPickups: 0,
          prematurePickups: 0,
          efficiencyRatePct: 0,
        },
        telemetryQuality: {
          totalPackets: 0,
          avgRssi: 0,
          avgSnr: 0,
          signalQuality: 'Weak',
        },
      };
    }

    const buildPerformanceQueries = (start: Date, end: Date) => {
      const p: (Date | string)[] = [start, end];
      let alertWhere = 'WHERE a.triggered_at BETWEEN $1 AND $2';
      let collWhere = 'WHERE cl.collected_at BETWEEN $1 AND $2';
      let srWhere = 'WHERE sr.recorded_at BETWEEN $1 AND $2';

      if (failClosed) {
        alertWhere += ' AND 1 = 0';
        collWhere += ' AND 1 = 0';
        srWhere += ' AND 1 = 0';
      } else if (effectiveDistrict) {
        p.push(toCanonicalDistrictId(effectiveDistrict)!);
        const dIdx = `$${p.length}`;
        alertWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
        collWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
        srWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
      }
      if (effectiveOwnerId) {
        p.push(effectiveOwnerId);
        const oIdx = `$${p.length}`;
        alertWhere += ` AND b.owner_id = ${oIdx}`;
        collWhere += ` AND b.owner_id = ${oIdx}`;
        srWhere += ` AND b.owner_id = ${oIdx}`;
      }

      const performanceAlertsQuery = `
        SELECT
          COUNT(a.id)::int AS total_alerts,
          COALESCE(SUM(CASE WHEN a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS resolved_alerts,
          COALESCE(SUM(CASE WHEN a.type IN ('bin_warning', 'bin_full') THEN 1 ELSE 0 END), 0)::int AS total_overflow_alerts,
          COALESCE(SUM(CASE WHEN a.is_resolved = true AND a.type IN ('bin_warning', 'bin_full') THEN 1 ELSE 0 END), 0)::int AS overflows_prevented,
          COALESCE(ROUND(AVG(CASE WHEN a.is_resolved = true AND a.resolved_at IS NOT NULL AND a.resolved_at >= a.triggered_at THEN EXTRACT(EPOCH FROM (a.resolved_at - a.triggered_at)) / 60 ELSE NULL END)), 0)::int AS avg_response_mins,
          COALESCE(SUM(CASE WHEN a.severity = 'critical' THEN 1 ELSE 0 END), 0)::int AS critical_total,
          COALESCE(SUM(CASE WHEN a.severity = 'critical' AND a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS critical_resolved,
          COALESCE(SUM(CASE WHEN a.severity = 'high' THEN 1 ELSE 0 END), 0)::int AS high_total,
          COALESCE(SUM(CASE WHEN a.severity = 'high' AND a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS high_resolved,
          COALESCE(SUM(CASE WHEN a.severity = 'medium' THEN 1 ELSE 0 END), 0)::int AS medium_total,
          COALESCE(SUM(CASE WHEN a.severity = 'medium' AND a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS medium_resolved,
          COALESCE(SUM(CASE WHEN a.severity = 'low' THEN 1 ELSE 0 END), 0)::int AS low_total,
          COALESCE(SUM(CASE WHEN a.severity = 'low' AND a.is_resolved = true THEN 1 ELSE 0 END), 0)::int AS low_resolved
        FROM alerts a
        LEFT JOIN smart_bins b ON b.id = a.bin_id
        ${alertWhere}
      `;

      const performanceCollectionQuery = `
        SELECT
          COUNT(cl.id)::int AS total_collections,
          COALESCE(ROUND(AVG(cl.fill_level_before)), 0)::int AS avg_fill_before,
          COALESCE(SUM(CASE WHEN cl.fill_level_before >= 75 THEN 1 ELSE 0 END), 0)::int AS optimal_collections
        FROM collection_logs cl
        LEFT JOIN smart_bins b ON b.id = cl.bin_id
        ${collWhere}
      `;

      const performanceTelemetryQuery = `
        SELECT
          COUNT(sr.id)::int AS total_readings,
          COALESCE(ROUND(AVG(sr.rssi)), 0)::int AS avg_rssi,
          COALESCE(ROUND(AVG(sr.snr), 1), 0)::numeric(5,1) AS avg_snr
        FROM sensor_readings sr
        LEFT JOIN smart_bins b ON b.id = sr.bin_id
        ${srWhere}
      `;

      return {
        alertsQuery: performanceAlertsQuery,
        collectionQuery: performanceCollectionQuery,
        telemetryQuery: performanceTelemetryQuery,
        p,
      };
    };

    const curr = buildPerformanceQueries(currentStart, currentEnd);
    const prev = buildPerformanceQueries(prevStart, prevEnd);

    const [currAlerts, prevAlerts, currColl, _prevColl, currTelem, _prevTelem] =
      await Promise.all([
        this.dataSource.query<RawPerformanceAlertsResult[]>(
          curr.alertsQuery,
          curr.p,
        ),
        this.dataSource.query<RawPerformanceAlertsResult[]>(
          prev.alertsQuery,
          prev.p,
        ),
        this.dataSource.query<RawCollectionEfficiencyResult[]>(
          curr.collectionQuery,
          curr.p,
        ),
        this.dataSource.query<RawCollectionEfficiencyResult[]>(
          prev.collectionQuery,
          prev.p,
        ),
        this.dataSource.query<RawTelemetryStatsResult[]>(
          curr.telemetryQuery,
          curr.p,
        ),
        this.dataSource.query<RawTelemetryStatsResult[]>(
          prev.telemetryQuery,
          prev.p,
        ),
      ]);

    const currA = currAlerts[0] || {};
    const prevA = prevAlerts[0] || {};
    const currC = currColl[0] || {};
    const telem = currTelem[0] || {};

    const totalAlerts = Number(currA.total_alerts || 0);
    const resolvedAlerts = Number(currA.resolved_alerts || 0);
    const alertResolutionRate =
      totalAlerts > 0
        ? Number(((resolvedAlerts / totalAlerts) * 100).toFixed(1))
        : 100;

    const totalOverflowAlerts = Number(currA.total_overflow_alerts || 0);
    const overflowsPrevented = Number(currA.overflows_prevented || 0);
    const prevOverflows = Number(prevA.overflows_prevented || 0);
    const overflowTrend = this.calculatePercentageChange(
      overflowsPrevented,
      prevOverflows,
    );
    const overflowEfficiencyRate =
      totalOverflowAlerts > 0
        ? Number(((overflowsPrevented / totalOverflowAlerts) * 100).toFixed(1))
        : 100;

    const avgResponseTimeMins = Number(currA.avg_response_mins || 0);
    const prevResponseTimeMins = Number(prevA.avg_response_mins || 0);
    const responseDiffMins = avgResponseTimeMins - prevResponseTimeMins;

    const totalCollections = Number(currC.total_collections || 0);
    const optimalCollections = Number(currC.optimal_collections || 0);
    const prematureCollections = Number(currC.premature_collections || 0);
    const collectionEfficiencyPct =
      totalCollections > 0
        ? Number(((optimalCollections / totalCollections) * 100).toFixed(1))
        : 100;

    return {
      overflowPrevention: {
        overflowsPrevented,
        totalOverflowAlerts,
        trendPct: overflowTrend,
        overflowsTrendPct: overflowTrend,
        efficiencyRatePct: overflowEfficiencyRate,
      },
      responseTime: {
        avgResponseTimeMins,
        prevResponseTimeMins,
        diffMins: responseDiffMins,
        status:
          responseDiffMins <= 0
            ? 'Faster than previous period'
            : 'Slower than previous period',
      },
      alertResolution: {
        totalAlerts,
        resolvedAlerts,
        resolutionRatePct: alertResolutionRate,
        bySeverity: {
          critical: {
            total: Number(currA.critical_total || 0),
            resolved: Number(currA.critical_resolved || 0),
          },
          high: {
            total: Number(currA.high_total || 0),
            resolved: Number(currA.high_resolved || 0),
          },
          medium: {
            total: Number(currA.medium_total || 0),
            resolved: Number(currA.medium_resolved || 0),
          },
          low: {
            total: Number(currA.low_total || 0),
            resolved: Number(currA.low_resolved || 0),
          },
        },
      },
      collectionEfficiency: {
        totalCollections,
        avgFillBeforePct: Number(currC.avg_fill_before || 0),
        optimalPickups: optimalCollections,
        standardPickups: Number(currC.standard_collections || 0),
        prematurePickups: prematureCollections,
        efficiencyRatePct: collectionEfficiencyPct,
      },
      telemetryQuality: {
        totalPackets: Number(telem.total_readings || telem.total_packets || 0),
        avgRssi: Number(telem.avg_rssi || 0),
        avgSnr: Number(telem.avg_snr || 0),
        signalQuality:
          Number(telem.avg_rssi || -100) >= -80
            ? 'Excellent'
            : Number(telem.avg_rssi || -100) >= -100
              ? 'Good'
              : 'Weak',
      },
    };
  }

  /**
   * 5. PRESERVED KPI SUMMARY (For top UI cards)
   * Scoped to the caller when invoked by an OWNER.
   */
  async getKpiSummary(filterDto: AnalyticsFilterDto, user?: RequestUser) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd, prevStart, prevEnd } =
      this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return {
        wasteCollected: '0 Tons',
        wasteTrend: '0% vs last period',
        collectionsDone: 0,
        collectionsTrend: '0% vs last period',
        overflowPrevented: 0,
        overflowTrend: '0% vs last period',
        avgPickupTime: '0 mins',
        pickupTrend: '0 mins vs last period',
        totalWasteCollected: {
          value: '0 Tons',
          raw: 0,
          trendPct: 0,
        },
        collectionTrips: {
          value: 0,
          trendPct: 0,
        },
        overflowsPrevented: {
          value: 0,
          trendPct: 0,
        },
        avgResponseTime: {
          value: '0 mins',
          rawMins: 0,
          diffMins: 0,
        },
      };
    }

    const buildKpiQueries = (start: Date, end: Date) => {
      const p: (Date | string)[] = [start, end];
      let wasteWhere = 'WHERE cl.collected_at BETWEEN $1 AND $2';
      let tripsWhere = 'WHERE cl.collected_at BETWEEN $1 AND $2';
      let alertsWhere =
        "WHERE a.is_resolved = true AND a.type IN ('bin_warning', 'bin_full') AND a.triggered_at BETWEEN $1 AND $2";
      let responseWhere =
        'WHERE a.is_resolved = true AND a.resolved_at IS NOT NULL AND a.resolved_at >= a.triggered_at AND a.triggered_at BETWEEN $1 AND $2';

      if (failClosed) {
        wasteWhere += ' AND 1 = 0';
        tripsWhere += ' AND 1 = 0';
        alertsWhere += ' AND 1 = 0';
        responseWhere += ' AND 1 = 0';
      } else if (effectiveDistrict) {
        p.push(toCanonicalDistrictId(effectiveDistrict)!);
        const dIdx = `$${p.length}`;
        wasteWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
        tripsWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
        alertsWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
        responseWhere += ` AND LOWER(TRIM(b.district)) = ${dIdx}`;
      }

      if (effectiveOwnerId) {
        p.push(effectiveOwnerId);
        const oIdx = `$${p.length}`;
        wasteWhere += ` AND b.owner_id = ${oIdx}`;
        tripsWhere += ` AND b.owner_id = ${oIdx}`;
        alertsWhere += ` AND b.owner_id = ${oIdx}`;
        responseWhere += ` AND b.owner_id = ${oIdx}`;
      }

      const wasteQuery = `
        SELECT 
          COALESCE(SUM(${WASTE_ESTIMATION.NOMINAL_BIN_CAPACITY_KG} * (cl.fill_level_before / 100.0)), 0) AS total_kg
        FROM collection_logs cl
        LEFT JOIN smart_bins b ON b.id = cl.bin_id
        ${wasteWhere}
      `;

      const tripsQuery = `
        SELECT COUNT(cl.id)::int AS total_trips
        FROM collection_logs cl
        LEFT JOIN smart_bins b ON b.id = cl.bin_id
        ${tripsWhere}
      `;

      const overflowsQuery = `
        SELECT COUNT(a.id)::int AS overflows_prevented
        FROM alerts a
        LEFT JOIN smart_bins b ON b.id = a.bin_id
        ${alertsWhere}
      `;

      const responseTimeQuery = `
        SELECT 
          COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (a.resolved_at - a.triggered_at)) / 60)), 0)::int AS avg_response_mins
        FROM alerts a
        LEFT JOIN smart_bins b ON b.id = a.bin_id
        ${responseWhere}
      `;

      return { wasteQuery, tripsQuery, overflowsQuery, responseTimeQuery, p };
    };

    const curr = buildKpiQueries(currentStart, currentEnd);
    const prev = buildKpiQueries(prevStart, prevEnd);

    const [
      currWaste,
      prevWaste,
      currTrips,
      prevTrips,
      currOverflows,
      prevOverflows,
      currResponse,
      prevResponse,
    ] = await Promise.all([
      this.dataSource.query<RawWasteTripsResult[]>(curr.wasteQuery, curr.p),
      this.dataSource.query<RawWasteTripsResult[]>(prev.wasteQuery, prev.p),
      this.dataSource.query<RawWasteTripsResult[]>(curr.tripsQuery, curr.p),
      this.dataSource.query<RawWasteTripsResult[]>(prev.tripsQuery, prev.p),
      this.dataSource.query<RawAlertsResult[]>(curr.overflowsQuery, curr.p),
      this.dataSource.query<RawAlertsResult[]>(prev.overflowsQuery, prev.p),
      this.dataSource.query<RawAlertsResult[]>(curr.responseTimeQuery, curr.p),
      this.dataSource.query<RawAlertsResult[]>(prev.responseTimeQuery, prev.p),
    ]);

    const currTotalKg = Number(currWaste[0]?.total_kg || 0);
    const prevTotalKg = Number(prevWaste[0]?.total_kg || 0);
    const totalTons = Number((currTotalKg / 1000).toFixed(1));
    const prevTons = Number((prevTotalKg / 1000).toFixed(1));

    const totalTrips = Number(currTrips[0]?.total_trips || 0);
    const prevTripsCount = Number(prevTrips[0]?.total_trips || 0);

    const overflowsPrevented = Number(
      currOverflows[0]?.overflows_prevented || 0,
    );
    const prevOverflowsCount = Number(
      prevOverflows[0]?.overflows_prevented || 0,
    );

    const avgResponseTime = Number(currResponse[0]?.avg_response_mins || 0);
    const prevAvgResponseTime = Number(prevResponse[0]?.avg_response_mins || 0);

    const wasteTrend = this.calculatePercentageChange(totalTons, prevTons);
    const tripsTrend = this.calculatePercentageChange(
      totalTrips,
      prevTripsCount,
    );
    const overflowTrend = this.calculatePercentageChange(
      overflowsPrevented,
      prevOverflowsCount,
    );
    const responseDiff = avgResponseTime - prevAvgResponseTime;

    return {
      wasteCollected: `${totalTons} Tons`,
      wasteTrend: `${wasteTrend >= 0 ? '+' : ''}${wasteTrend}% vs last period`,
      collectionsDone: totalTrips,
      collectionsTrend: `${tripsTrend >= 0 ? '+' : ''}${tripsTrend}% vs last period`,
      overflowPrevented: overflowsPrevented,
      overflowTrend: `${overflowTrend >= 0 ? '+' : ''}${overflowTrend}% vs last period`,
      avgPickupTime: `${avgResponseTime} mins`,
      pickupTrend: `${responseDiff <= 0 ? '' : '+'}${responseDiff} mins vs last period`,
      totalWasteCollected: {
        value: `${totalTons} Tons`,
        raw: totalTons,
        trendPct: wasteTrend,
      },
      collectionTrips: {
        value: totalTrips,
        trendPct: tripsTrend,
      },
      overflowsPrevented: {
        value: overflowsPrevented,
        trendPct: overflowTrend,
      },
      avgResponseTime: {
        value: `${avgResponseTime} mins`,
        rawMins: avgResponseTime,
        diffMins: responseDiff,
      },
    };
  }

  /**
   * 6. PRESERVED WEEKLY TRENDS (Fill rate and pickup trends)
   * Scoped to the caller when invoked by an OWNER.
   */
  async getWeeklyTrends(filterDto: AnalyticsFilterDto, user?: RequestUser) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd } = this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return [];
    }

    const params: (Date | string)[] = [currentStart, currentEnd];
    let srWhere = '';
    let clWhere = '';

    if (failClosed) {
      srWhere += ' AND 1 = 0';
      clWhere += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      params.push(toCanonicalDistrictId(effectiveDistrict)!);
      const dIdx = `$${params.length}`;
      srWhere += ` AND LOWER(TRIM(b_sr.district)) = ${dIdx}`;
      clWhere += ` AND LOWER(TRIM(b_cl.district)) = ${dIdx}`;
    }

    if (effectiveOwnerId) {
      params.push(effectiveOwnerId);
      const oIdx = `$${params.length}`;
      srWhere += ` AND b_sr.owner_id = ${oIdx}`;
      clWhere += ` AND b_cl.owner_id = ${oIdx}`;
    }

    const trendsQuery = `
      SELECT 
        TO_CHAR(d.day, 'YYYY-MM-DD') AS day_date,
        COALESCE(sr.avg_fill, 0)::int AS avg_fill,
        COALESCE(cl.pickup_count, 0)::int AS pickup_count
      FROM generate_series($1::timestamptz, $2::timestamptz, '1 day'::interval) d(day)
      LEFT JOIN (
        SELECT 
          DATE_TRUNC('day', sr_inner.recorded_at AT TIME ZONE 'UTC') AS day_ts,
          ROUND(AVG(sr_inner.fill_level_pct))::int AS avg_fill
        FROM sensor_readings sr_inner
        LEFT JOIN smart_bins b_sr ON b_sr.id = sr_inner.bin_id
        WHERE sr_inner.recorded_at BETWEEN $1 AND $2 ${srWhere}
        GROUP BY 1
      ) sr ON sr.day_ts = DATE_TRUNC('day', d.day)
      LEFT JOIN (
        SELECT 
          DATE_TRUNC('day', cl_inner.collected_at AT TIME ZONE 'UTC') AS day_ts,
          COUNT(cl_inner.id)::int AS pickup_count
        FROM collection_logs cl_inner
        LEFT JOIN smart_bins b_cl ON b_cl.id = cl_inner.bin_id
        WHERE cl_inner.collected_at BETWEEN $1 AND $2 ${clWhere}
        GROUP BY 1
      ) cl ON cl.day_ts = DATE_TRUNC('day', d.day)
      ORDER BY day_date ASC
    `;

    const rawTrends = await this.dataSource.query<RawDailyTrendResult[]>(
      trendsQuery,
      params,
    );

    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    return (rawTrends || []).map((row) => {
      const dateObj = new Date(row.day_date);
      const dayName = isNaN(dateObj.getTime())
        ? 'Day'
        : dayNames[dateObj.getUTCDay()];

      return {
        day: dayName,
        date: row.day_date,
        fillLevel: Number(row.avg_fill || 0),
        val: Number(row.avg_fill || 0),
        pickups: Number(row.pickup_count || 0),
      };
    });
  }

  /**
   * 7. PRESERVED DISTRICT LEVEL ANALYTICS
   * Scoped to the caller when invoked by an OWNER.
   */
  async getDistrictAnalytics(
    filterDto: AnalyticsFilterDto,
    user?: RequestUser,
  ) {
    const effectiveOwnerId = this.getEffectiveOwnerId(filterDto, user);
    const { district: effectiveDistrict, failClosed } =
      this.getEffectiveDistrict(filterDto, user);
    const { currentStart, currentEnd } = this.resolveDateIntervals(filterDto);

    if (failClosed) {
      return [];
    }

    const params: (Date | string)[] = [currentStart, currentEnd];
    let where = 'WHERE b.deleted_at IS NULL';

    if (failClosed) {
      where += ' AND 1 = 0';
    } else if (effectiveDistrict) {
      params.push(toCanonicalDistrictId(effectiveDistrict)!);
      where += ` AND LOWER(TRIM(b.district)) = $${params.length}`;
    }

    if (effectiveOwnerId) {
      params.push(effectiveOwnerId);
      where += ` AND b.owner_id = $${params.length}`;
    }

    const districtExpr = `COALESCE(NULLIF(TRIM(b.district), ''), 'Unassigned')`;

    const districtQuery = `
      SELECT 
        ${districtExpr} AS district,
        COUNT(b.id)::int AS total_bins,
        COALESCE(ROUND(AVG(bs.fill_level_pct)), 0)::int AS avg_fill_level,
        COALESCE(SUM(cl_agg.pickup_count), 0)::int AS total_pickups
      FROM smart_bins b
      LEFT JOIN bin_statuses bs ON bs.bin_id = b.id
      LEFT JOIN (
        SELECT bin_id, COUNT(id)::int AS pickup_count
        FROM collection_logs
        WHERE collected_at BETWEEN $1 AND $2
        GROUP BY bin_id
      ) cl_agg ON cl_agg.bin_id = b.id
      ${where}
      GROUP BY ${districtExpr}
      ORDER BY total_bins DESC, avg_fill_level DESC
    `;

    const rows = await this.dataSource.query<RawDistrictResult[]>(
      districtQuery,
      params,
    );

    const defaultWasteTypes = [
      'Plastic / Organic',
      'Recyclables',
      'General Waste',
      'Organic / Packaging',
      'Commercial / Packaging',
    ];

    return rows.map((row, idx) => {
      const avgFill = Number(row.avg_fill_level || 0);
      let status: 'Critical' | 'Warning' | 'Optimal' = 'Optimal';
      if (avgFill >= 75) {
        status = 'Critical';
      } else if (avgFill >= 60) {
        status = 'Warning';
      }

      return {
        district: row.district,
        totalBins: Number(row.total_bins || 0),
        avgFillLevel: avgFill,
        status,
        topWasteType: defaultWasteTypes[idx % defaultWasteTypes.length],
        totalPickups: Number(row.total_pickups || 0),
      };
    });
  }

  /**
   * 8. EXPORT REPORTS (CSV and PDF formats)
   * Scoped to the caller when invoked by an OWNER.
   */
  async exportReport(
    filterDto: AnalyticsFilterDto,
    format: ExportFormat = ExportFormat.CSV,
    user?: RequestUser,
  ): Promise<{ stream: Readable; filename: string; contentType: string }> {
    const { district: effectiveDistrict } = this.getEffectiveDistrict(
      filterDto,
      user,
    );
    const [
      platformStats,
      deviceUsage,
      ownerStats,
      performance,
      districts,
      trends,
    ] = await Promise.all([
      this.getPlatformStats(filterDto, user),
      this.getDeviceUsage(filterDto, user),
      this.getOwnerAnalytics(filterDto, user),
      this.getPlatformPerformance(filterDto, user),
      this.getDistrictAnalytics(filterDto, user),
      this.getWeeklyTrends(filterDto, user),
    ]);

    const timestamp = new Date().toISOString().split('T')[0];

    const districtDisplay = effectiveDistrict
      ? user?.role === UserRole.SUB_ADMIN
        ? `${effectiveDistrict} (Enforced)`
        : effectiveDistrict
      : filterDto.district || 'All Districts';

    if (format === ExportFormat.PDF) {
      const pdfSummary = `
================================================================================
                    SMARTBIN PLATFORM ANALYTICS REPORT
================================================================================
Generated At : ${new Date().toUTCString()}
Time Range   : ${filterDto.range || '7d'} (${platformStats.period.startDate} to ${platformStats.period.endDate})
District     : ${districtDisplay}

--------------------------------------------------------------------------------
1. EXECUTIVE PLATFORM SUMMARY
--------------------------------------------------------------------------------
Total SmartBins        : ${platformStats.smartBins.total} (Available: ${platformStats.smartBins.available}, Warning: ${platformStats.smartBins.warning}, Full: ${platformStats.smartBins.full}, Offline: ${platformStats.smartBins.offline})
Total Gateways         : ${platformStats.gateways.total} (Online: ${platformStats.gateways.online}, Offline: ${platformStats.gateways.offline}, Uptime: ${platformStats.gateways.onlineRatePct}%)
Total Waste Collected  : ${platformStats.wasteAndOperations.totalWasteTons} Tons (${platformStats.wasteAndOperations.wasteTrendPct}% vs last period)
Total Collection Trips : ${platformStats.wasteAndOperations.collectionTrips} (${platformStats.wasteAndOperations.tripsTrendPct}% vs last period)
Overflows Prevented    : ${platformStats.wasteAndOperations.overflowsPrevented} (${platformStats.wasteAndOperations.overflowsTrendPct}% vs last period)
Avg MTTR Response Time : ${platformStats.wasteAndOperations.avgResponseTimeMins} mins (${platformStats.wasteAndOperations.responseDiffMins} mins diff)
Alert Resolution Rate  : ${platformStats.alerts.resolutionRatePct}% (${platformStats.alerts.resolved}/${platformStats.alerts.total} resolved)

--------------------------------------------------------------------------------
2. SMARTBIN & GATEWAY USAGE
--------------------------------------------------------------------------------
Fill Distribution      : 0-25%: ${deviceUsage.smartBins.fillLevelDistribution.low_0_25} | 26-50%: ${deviceUsage.smartBins.fillLevelDistribution.moderate_26_50} | 51-75%: ${deviceUsage.smartBins.fillLevelDistribution.elevated_51_75} | 76-100%: ${deviceUsage.smartBins.fillLevelDistribution.critical_76_100}
Battery Health         : High (>80%): ${deviceUsage.smartBins.batteryHealthDistribution.high_above_80} | Med (20-80%): ${deviceUsage.smartBins.batteryHealthDistribution.medium_20_to_80} | Low (<20%): ${deviceUsage.smartBins.batteryHealthDistribution.low_below_20}
Connected Density      : Avg ${deviceUsage.gateways.avgBinsPerGateway} bins/gateway (Max: ${deviceUsage.gateways.maxBinsConnected})
Telemetry Quality      : ${deviceUsage.telemetry.totalReadings} packets (Avg RSSI: ${deviceUsage.telemetry.avgRssi} dBm, SNR: ${deviceUsage.telemetry.avgSnr} dB)

--------------------------------------------------------------------------------
3. OWNER STATISTICS & LEADERBOARD
--------------------------------------------------------------------------------
Total Owners           : ${ownerStats.summary.totalOwners} (Active: ${ownerStats.summary.activeOwners})
Total Bins Managed     : ${ownerStats.summary.totalBinsManaged} (Avg: ${ownerStats.summary.avgBinsPerOwner} bins/owner)
Owner Breakdown:
${ownerStats.owners.map((o) => `  - ${o.name} (${o.email}): ${o.totalBins} Bins, ${o.totalWasteTons} Tons, ${o.totalPickups} Pickups, Alerts: ${o.activeAlertsCount}`).join('\n')}

--------------------------------------------------------------------------------
4. PLATFORM PERFORMANCE & SLA
--------------------------------------------------------------------------------
Collection Efficiency  : ${performance.collectionEfficiency.efficiencyRatePct}% optimal fill collections (Avg: ${performance.collectionEfficiency.avgFillBeforePct}%)
Resolution by Severity : Critical: ${performance.alertResolution.bySeverity.critical.resolved}/${performance.alertResolution.bySeverity.critical.total} | High: ${performance.alertResolution.bySeverity.high.resolved}/${performance.alertResolution.bySeverity.high.total} | Medium: ${performance.alertResolution.bySeverity.medium.resolved}/${performance.alertResolution.bySeverity.medium.total}

--------------------------------------------------------------------------------
5. DISTRICT LEVEL BREAKDOWN
--------------------------------------------------------------------------------
${districts.map((d) => `  - ${d.district}: ${d.totalBins} Bins | Fill: ${d.avgFillLevel}% | Status: ${d.status} | Pickups: ${d.totalPickups}`).join('\n')}
================================================================================
`.trim();

      const stream = Readable.from(Buffer.from(pdfSummary, 'utf-8'));
      return {
        stream,
        filename: `smartbin-analytics-report-${timestamp}.txt`,
        contentType: 'text/plain; charset=utf-8',
      };
    }

    // CSV Multi-Section Export
    const csv: string[] = [];
    csv.push('SMARTBIN ANALYTICS & PERFORMANCE REPORT');
    csv.push(`Generated At,${new Date().toISOString()}`);
    csv.push(
      `Time Window,${filterDto.range || '7d'} (${platformStats.period.startDate} to ${platformStats.period.endDate})`,
    );
    csv.push(`District Filter,${districtDisplay}`);
    csv.push('');

    // Section 1: Executive KPI Summary
    csv.push('=== 1. EXECUTIVE PLATFORM SUMMARY ===');
    csv.push('Metric,Value,Trend / Note');
    csv.push(
      `Total Waste Collected,"${platformStats.wasteAndOperations.totalWasteTons} Tons","${platformStats.wasteAndOperations.wasteTrendPct}% vs last period"`,
    );
    csv.push(
      `Collection Trips,${platformStats.wasteAndOperations.collectionTrips},"${platformStats.wasteAndOperations.tripsTrendPct}% vs last period"`,
    );
    csv.push(
      `Overflows Prevented,${platformStats.wasteAndOperations.overflowsPrevented},"${platformStats.wasteAndOperations.overflowsTrendPct}% vs last period"`,
    );
    csv.push(
      `Avg MTTR Response Time,"${platformStats.wasteAndOperations.avgResponseTimeMins} mins","${platformStats.wasteAndOperations.responseDiffMins} mins diff"`,
    );
    csv.push(
      `Total SmartBins,${platformStats.smartBins.total},"Avg fill ${platformStats.smartBins.avgFillLevelPct}%"`,
    );
    csv.push(
      `Active / Online Gateways,"${platformStats.gateways.online}/${platformStats.gateways.total}","${platformStats.gateways.onlineRatePct}% online"`,
    );
    csv.push(
      `Alert Resolution Rate,"${platformStats.alerts.resolutionRatePct}%","${platformStats.alerts.resolved}/${platformStats.alerts.total} resolved"`,
    );
    csv.push('');

    // Section 2: SmartBin & Gateway Usage
    csv.push('=== 2. SMARTBIN & GATEWAY USAGE ===');
    csv.push('Device Type,Metric,Value');
    csv.push(
      `SmartBins,Fill Level 0-25%,${deviceUsage.smartBins.fillLevelDistribution.low_0_25}`,
    );
    csv.push(
      `SmartBins,Fill Level 26-50%,${deviceUsage.smartBins.fillLevelDistribution.moderate_26_50}`,
    );
    csv.push(
      `SmartBins,Fill Level 51-75%,${deviceUsage.smartBins.fillLevelDistribution.elevated_51_75}`,
    );
    csv.push(
      `SmartBins,Fill Level 76-100%,${deviceUsage.smartBins.fillLevelDistribution.critical_76_100}`,
    );
    csv.push(
      `SmartBins,Battery High (>80%),${deviceUsage.smartBins.batteryHealthDistribution.high_above_80}`,
    );
    csv.push(
      `SmartBins,Battery Medium (20-80%),${deviceUsage.smartBins.batteryHealthDistribution.medium_20_to_80}`,
    );
    csv.push(
      `SmartBins,Battery Low (<20%),${deviceUsage.smartBins.batteryHealthDistribution.low_below_20}`,
    );
    csv.push(
      `Gateways,Average Bins Per Gateway,${deviceUsage.gateways.avgBinsPerGateway}`,
    );
    csv.push(
      `Gateways,Max Bins Connected,${deviceUsage.gateways.maxBinsConnected}`,
    );
    csv.push(
      `Telemetry,Total Packets Recorded,${deviceUsage.telemetry.totalReadings}`,
    );
    csv.push(`Telemetry,Avg RSSI (dBm),${deviceUsage.telemetry.avgRssi}`);
    csv.push(`Telemetry,Avg SNR (dB),${deviceUsage.telemetry.avgSnr}`);
    csv.push('');

    // Section 3: Owner Statistics
    csv.push('=== 3. OWNER STATISTICS & UTILIZATION ===');
    csv.push(
      'Owner ID,Owner Name,Email,Phone,Location,Total Bins,Online Bins,Offline Bins,Total Waste (Kg),Total Pickups,Avg Fill Level (%),Active Alerts,Status',
    );
    ownerStats.owners.forEach((o) => {
      csv.push(
        `"${o.ownerId}","${o.name}","${o.email}","${o.phone}","${o.location}",${o.totalBins},${o.onlineBins},${o.offlineBins},${o.totalWasteKg},${o.totalPickups},${o.avgFillLevelPct}%,${o.activeAlertsCount},${o.isActive ? 'Active' : 'Inactive'}`,
      );
    });
    csv.push('');

    // Section 4: Platform Performance & SLA
    csv.push('=== 4. PLATFORM PERFORMANCE & SLA ===');
    csv.push('Performance Metric,Value,Target / Benchmark');
    csv.push(
      `Collection Efficiency Rate,"${performance.collectionEfficiency.efficiencyRatePct}%",">= 80% optimal fill collections"`,
    );
    csv.push(
      `Average Fill Before Pickup,"${performance.collectionEfficiency.avgFillBeforePct}%","Target: 75-90%"`,
    );
    csv.push(
      `Premature Pickups (<60%),${performance.collectionEfficiency.prematurePickups},"Target: 0"`,
    );
    csv.push(
      `Critical Alerts Resolved,"${performance.alertResolution.bySeverity.critical.resolved}/${performance.alertResolution.bySeverity.critical.total}","Target: 100%"`,
    );
    csv.push(
      `High Severity Alerts Resolved,"${performance.alertResolution.bySeverity.high.resolved}/${performance.alertResolution.bySeverity.high.total}","Target: 100%"`,
    );
    csv.push('');

    // Section 5: District Breakdown
    csv.push('=== 5. DISTRICT LEVEL PERFORMANCE ===');
    csv.push(
      'District / Location,Total Bins,Avg Fill Level (%),Status,Dominant Category,Total Pickups',
    );
    districts.forEach((d) => {
      csv.push(
        `"${d.district}",${d.totalBins},${d.avgFillLevel}%,"${d.status}","${d.topWasteType}",${d.totalPickups}`,
      );
    });
    csv.push('');

    // Section 6: Daily Trends
    csv.push('=== 6. DAILY FILL RATE & PICKUP TRENDS ===');
    csv.push('Date,Day,Avg Fill Level (%),Total Pickups');
    trends.forEach((t) => {
      csv.push(`"${t.date}","${t.day}",${t.fillLevel}%,${t.pickups}`);
    });

    const csvContent = csv.join('\n');
    const stream = Readable.from(Buffer.from(csvContent, 'utf-8'));

    return {
      stream,
      filename: `smartbin-analytics-report-${timestamp}.csv`,
      contentType: 'text/csv; charset=utf-8',
    };
  }

  /**
   * Resolves the date boundary for comparison based on presets or custom start/end dates
   */
  public resolveDateIntervals(filter: AnalyticsFilterDto): DateIntervals {
    let currentEnd: Date;
    if (filter.endDate) {
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(filter.endDate.trim());
      currentEnd = new Date(filter.endDate);
      if (isNaN(currentEnd.getTime())) {
        throw new BadRequestException('Invalid endDate provided');
      }
      if (isDateOnly) {
        currentEnd.setUTCHours(23, 59, 59, 999);
      }
    } else {
      currentEnd = new Date();
    }

    let durationDays = 7;

    if (filter.startDate) {
      const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(filter.startDate.trim());
      const customStart = new Date(filter.startDate);
      if (isNaN(customStart.getTime())) {
        throw new BadRequestException('Invalid startDate provided');
      }
      if (isDateOnly) {
        customStart.setUTCHours(0, 0, 0, 0);
      }
      if (customStart > currentEnd) {
        throw new BadRequestException('startDate cannot be after endDate');
      }
      const durationMs = currentEnd.getTime() - customStart.getTime();
      durationDays = Math.max(1, Math.ceil(durationMs / (1000 * 60 * 60 * 24)));

      const prevEnd = new Date(customStart.getTime());
      const prevStart = new Date(
        prevEnd.getTime() - Math.max(durationMs, 24 * 60 * 60 * 1000),
      );
      return {
        currentStart: customStart,
        currentEnd,
        prevStart,
        prevEnd,
        durationDays,
      };
    }

    switch (filter.range) {
      case DateRange.TWENTY_FOUR_HOURS:
        durationDays = 1;
        break;
      case DateRange.THIRTY_DAYS:
        durationDays = 30;
        break;
      case DateRange.NINETY_DAYS:
        durationDays = 90;
        break;
      case DateRange.ONE_YEAR:
        durationDays = 365;
        break;
      case DateRange.SEVEN_DAYS:
      default:
        durationDays = 7;
        break;
    }

    const currentStart = new Date(currentEnd);
    currentStart.setDate(currentEnd.getDate() - durationDays);

    const prevEnd = new Date(currentStart);
    const prevStart = new Date(prevEnd);
    prevStart.setDate(prevEnd.getDate() - durationDays);

    return { currentStart, currentEnd, prevStart, prevEnd, durationDays };
  }

  /**
   * Utility to calculate % difference for UI indicators
   */
  public calculatePercentageChange(current: number, previous: number): number {
    if (previous === 0) return current > 0 ? 100 : 0;
    return Number((((current - previous) / previous) * 100).toFixed(1));
  }
}
