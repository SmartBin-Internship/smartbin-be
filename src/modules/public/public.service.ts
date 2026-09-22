import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatusEnum } from '../bins/entities/bin-status.entity';
import { AnalyticsService } from '../analytics/analytics.service';
import { DateRange } from '../analytics/dto/analytics-filter.dto';

export type PublicBinStatus = 'available' | 'warning' | 'full' | 'offline';

/**
 * The three headline percentages the public Home hero shows. Deliberately only
 * rates and trends — no bin, gateway, owner or tonnage counts, which would say
 * how large the deployment is and who is on it.
 */
export interface PublicStats {
  gatewayOnlineRatePct: number;
  alertResolutionRatePct: number;
  overflowsTrendPct: number;
}

/**
 * Window the public stats are computed over. Fixed rather than caller-supplied:
 * the route takes no query parameters at all, so an anonymous visitor can't
 * sweep ranges/districts/owners to infer anything the three numbers don't
 * already say. Matches the `{ range: "30d" }` default the admin content
 * preview requests, so the hero shows the same figures the editor previewed.
 */
const PUBLIC_STATS_RANGE = DateRange.THIRTY_DAYS;

export interface PublicBin {
  id: string;
  name: string;
  locationName: string | null;
  latitude: number | null;
  longitude: number | null;
  status: PublicBinStatus;
  fillLevelPct: number | null;
  batteryPct: number | null;
  recordedAt: string | null;
}

@Injectable()
export class PublicService {
  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepo: Repository<SmartBin>,
    private readonly analyticsService: AnalyticsService,
  ) {}

  /**
   * The Home hero's three highlight numbers. Delegates to the same
   * `getPlatformStats` the admin Reports page and the CMS content preview read,
   * with no `user`, so the figures are platform-wide and identical to what the
   * editor saw — then keeps only the three rates the hero renders.
   */
  async getStats(): Promise<PublicStats> {
    const stats = await this.analyticsService.getPlatformStats({
      range: PUBLIC_STATS_RANGE,
    });

    return {
      gatewayOnlineRatePct: stats.gateways.onlineRatePct,
      alertResolutionRatePct: stats.alerts.resolutionRatePct,
      overflowsTrendPct: stats.wasteAndOperations.overflowsTrendPct,
    };
  }

  /**
   * Public-safe projection of the smart bin network: identity, coordinates and a
   * derived status only. No owner, device EUI or gateway data is exposed.
   */
  async getBins(): Promise<PublicBin[]> {
    const bins = await this.binRepo.find({
      where: { latitude: Not(IsNull()), longitude: Not(IsNull()) },
      relations: { status: true },
      order: { name: 'ASC' },
    });

    return bins.map((bin) => {
      const status = bin.status ?? null;
      const hasReading = Boolean(status?.recordedAt);
      const fill =
        hasReading && status?.fillLevelPct != null
          ? Number(status.fillLevelPct)
          : null;

      return {
        id: bin.id,
        name: bin.name,
        locationName: bin.locationName ?? null,
        latitude: bin.latitude != null ? Number(bin.latitude) : null,
        longitude: bin.longitude != null ? Number(bin.longitude) : null,
        status: this.deriveStatus(bin, status?.status, fill, hasReading),
        fillLevelPct: fill,
        batteryPct:
          hasReading && status?.batteryPct != null
            ? Number(status.batteryPct)
            : null,
        recordedAt: status?.recordedAt
          ? new Date(status.recordedAt).toISOString()
          : null,
      };
    });
  }

  private deriveStatus(
    bin: SmartBin,
    apiStatus: BinStatusEnum | undefined,
    fill: number | null,
    hasReading: boolean,
  ): PublicBinStatus {
    if (
      apiStatus === BinStatusEnum.OFFLINE ||
      apiStatus === BinStatusEnum.MAINTENANCE
    ) {
      return 'offline';
    }
    if (!hasReading || fill == null) return 'offline';

    const critical = bin.criticalThreshold ?? 90;
    const warning = bin.warningThreshold ?? 80;

    if (apiStatus === BinStatusEnum.FULL || fill >= critical) return 'full';
    if (apiStatus === BinStatusEnum.WARNING || fill >= warning)
      return 'warning';
    return 'available';
  }
}
