import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, SelectQueryBuilder } from 'typeorm';
import { Alert } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  AlertCategoryFilter,
  AlertSortBy,
  AlertStatusFilter,
  QueryAlertsDto,
  SortOrder,
} from './dto/query-alerts.dto';
import { CreateAlertDto } from './dto/create-alert.dto';
import { ResolveAlertDto } from './dto/resolve-alert.dto';
import { BulkResolveAlertsDto } from './dto/bulk-resolve-alerts.dto';
import { AcknowledgeAlertDto } from './dto/acknowledge-alert.dto';
import { BatchAcknowledgeAlertsDto } from './dto/batch-acknowledge-alerts.dto';
import { ExportAlertsDto, ExportFormat } from './dto/export-alerts.dto';
import {
  AlertType,
  AlertSeverity,
  getDefaultSeverityForType,
} from '../../common/enums/alert-type.enum';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
}

export interface PaginatedAlertsResult {
  data: Alert[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface AlertStatsResult {
  totalAlerts: number;
  unresolvedAlerts: number;
  resolvedAlerts: number;
  bySeverity: {
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  byCategory: {
    capacity: number;
    connectivity: number;
    hardware: number;
    incident: number;
  };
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
   * Create a new alert (used by other modules: bins simulator, maintenance)
   */
  async createAlert(params: {
    binId: string;
    type: AlertType;
    message: string;
    severity?: AlertSeverity;
  }): Promise<Alert> {
    const severity = params.severity ?? getDefaultSeverityForType(params.type);

    const alert = this.alertRepository.create({
      binId: params.binId,
      type: params.type,
      severity,
      message: params.message,
      isResolved: false,
      isAcknowledged: false,
      triggeredAt: new Date(),
    });

    return this.alertRepository.save(alert);
  }

  /**
   * Helper to build base query with common filters & relations
   */
  private buildFilteredQuery(
    dto: {
      status?: AlertStatusFilter;
      type?: AlertType;
      severity?: AlertSeverity;
      category?: AlertCategoryFilter;
      binId?: string;
      search?: string;
      startDate?: string;
      endDate?: string;
    },
    user: RequestUser,
  ): SelectQueryBuilder<Alert> {
    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .leftJoinAndSelect('bin.status', 'binStatus');

    // Owner only sees their bins + exclude admin-only alerts
    if (user.role !== UserRole.SUPER_ADMIN) {
      query
        .andWhere('bin.ownerId = :ownerId', { ownerId: user.userId })
        .andWhere('alert.type != :adminOnlyType', {
          adminOnlyType: AlertType.MAINTENANCE_REQUESTED,
        });
    }

    if (dto.status === AlertStatusFilter.UNRESOLVED) {
      query.andWhere('alert.isResolved = false');
    } else if (dto.status === AlertStatusFilter.RESOLVED) {
      query.andWhere('alert.isResolved = true');
    }

    if (dto.type) {
      query.andWhere('alert.type = :type', { type: dto.type });
    }

    if (dto.severity) {
      query.andWhere('alert.severity = :severity', { severity: dto.severity });
    }

    if (dto.category && dto.category !== AlertCategoryFilter.ALL) {
      switch (dto.category) {
        case AlertCategoryFilter.CAPACITY:
          query.andWhere('alert.type IN (:...capacityTypes)', {
            capacityTypes: [AlertType.BIN_WARNING, AlertType.BIN_FULL],
          });
          break;
        case AlertCategoryFilter.CONNECTIVITY:
          query.andWhere('alert.type IN (:...connectivityTypes)', {
            connectivityTypes: [AlertType.BIN_OFFLINE, AlertType.BATTERY_LOW],
          });
          break;
        case AlertCategoryFilter.HARDWARE:
          query.andWhere('alert.type = :hardwareType', {
            hardwareType: AlertType.SENSOR_FAULT,
          });
          break;
        case AlertCategoryFilter.INCIDENT:
          query.andWhere('alert.type IN (:...incidentTypes)', {
            incidentTypes: [
              AlertType.DAMAGE_REPORTED,
              AlertType.MAINTENANCE_REQUESTED,
              AlertType.MAINTENANCE_UPDATED,
            ],
          });
          break;
      }
    }

    if (dto.binId) {
      query.andWhere('alert.binId = :binId', { binId: dto.binId });
    }

    if (dto.search && dto.search.trim() !== '') {
      const searchTerm = `%${dto.search.trim().toLowerCase()}%`;
      query.andWhere(
        '(LOWER(bin.name) LIKE :search OR LOWER(bin.locationName) LIKE :search OR LOWER(alert.message) LIKE :search)',
        { search: searchTerm },
      );
    }

    if (dto.startDate) {
      query.andWhere('alert.triggeredAt >= :startDate', {
        startDate: new Date(dto.startDate),
      });
    }
    if (dto.endDate) {
      query.andWhere('alert.triggeredAt <= :endDate', {
        endDate: new Date(dto.endDate),
      });
    }

    return query;
  }

  async findAll(
    queryDto: QueryAlertsDto,
    user: RequestUser,
  ): Promise<PaginatedAlertsResult> {
    const page = Math.max(1, queryDto.page ?? 1);
    const limit = Math.min(100, Math.max(1, queryDto.limit ?? 20));
    const skip = (page - 1) * limit;

    const query = this.buildFilteredQuery(queryDto, user);

    const sortOrder = queryDto.sortOrder === SortOrder.ASC ? 'ASC' : 'DESC';

    switch (queryDto.sortBy) {
      case AlertSortBy.RESOLVED_AT:
        query.orderBy('alert.resolvedAt', sortOrder, 'NULLS LAST');
        break;
      case AlertSortBy.SEVERITY:
        query.orderBy('alert.severity', sortOrder);
        break;
      case AlertSortBy.TYPE:
        query.orderBy('alert.type', sortOrder);
        break;
      case AlertSortBy.BIN_NAME:
        query.orderBy('bin.name', sortOrder);
        break;
      case AlertSortBy.TRIGGERED_AT:
      default:
        query.orderBy('alert.triggeredAt', sortOrder);
        break;
    }

    query.skip(skip).take(limit);

    const [data, total] = await query.getManyAndCount();
    const totalPages = Math.ceil(total / limit) || 1;

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages,
      },
    };
  }

  async findAllForUser(user: RequestUser): Promise<Alert[]> {
    return this.buildFilteredQuery({ status: AlertStatusFilter.ALL }, user)
      .orderBy('alert.triggeredAt', 'DESC')
      .getMany();
  }

  async findUnresolvedForUser(user: RequestUser): Promise<Alert[]> {
    return this.buildFilteredQuery(
      { status: AlertStatusFilter.UNRESOLVED },
      user,
    )
      .orderBy('alert.triggeredAt', 'DESC')
      .getMany();
  }

  async getStats(user: RequestUser): Promise<AlertStatsResult> {
    const baseQuery = this.buildFilteredQuery({}, user);
    const totalAlerts = await baseQuery.getCount();

    const unresolvedAlerts = await this.buildFilteredQuery(
      { status: AlertStatusFilter.UNRESOLVED },
      user,
    ).getCount();

    const resolvedAlerts = totalAlerts - unresolvedAlerts;

    const rawSeverity = await this.buildFilteredQuery(
      { status: AlertStatusFilter.UNRESOLVED },
      user,
    )
      .select('alert.severity', 'severity')
      .addSelect('COUNT(alert.id)', 'count')
      .groupBy('alert.severity')
      .getRawMany<{ severity: string; count: string | number }>();

    const severityMap: Record<string, number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
    };
    rawSeverity.forEach((row) => {
      if (row.severity) {
        severityMap[row.severity] = Number(row.count || 0);
      }
    });

    const rawTypes = await this.buildFilteredQuery(
      { status: AlertStatusFilter.UNRESOLVED },
      user,
    )
      .select('alert.type', 'type')
      .addSelect('COUNT(alert.id)', 'count')
      .groupBy('alert.type')
      .getRawMany<{ type: string; count: string | number }>();

    const typeCountMap: Record<string, number> = {};
    rawTypes.forEach((row) => {
      if (row.type) {
        typeCountMap[row.type] = Number(row.count || 0);
      }
    });

    const capacity =
      (typeCountMap[AlertType.BIN_WARNING] || 0) +
      (typeCountMap[AlertType.BIN_FULL] || 0);
    const connectivity =
      (typeCountMap[AlertType.BIN_OFFLINE] || 0) +
      (typeCountMap[AlertType.BATTERY_LOW] || 0);
    const hardware = typeCountMap[AlertType.SENSOR_FAULT] || 0;
    const incident =
      (typeCountMap[AlertType.DAMAGE_REPORTED] || 0) +
      (typeCountMap[AlertType.MAINTENANCE_REQUESTED] || 0) +
      (typeCountMap[AlertType.MAINTENANCE_UPDATED] || 0);

    return {
      totalAlerts,
      unresolvedAlerts,
      resolvedAlerts,
      bySeverity: {
        critical: severityMap.critical || 0,
        high: severityMap.high || 0,
        medium: severityMap.medium || 0,
        low: severityMap.low || 0,
      },
      byCategory: {
        capacity,
        connectivity,
        hardware,
        incident,
      },
    };
  }

  /**
   * Public API: manually create / report an alert
   */
  async create(dto: CreateAlertDto, user: RequestUser): Promise<Alert> {
    const bin = await this.binRepository.findOne({
      where: { id: dto.binId },
    });

    if (!bin) {
      throw new NotFoundException(`SmartBin with id "${dto.binId}" not found`);
    }

    if (user.role !== UserRole.SUPER_ADMIN && bin.ownerId !== user.userId) {
      throw new ForbiddenException(
        'You can only report alerts or incidents for bins you own',
      );
    }

    const severity = dto.severity ?? getDefaultSeverityForType(dto.type);

    const alert = this.alertRepository.create({
      binId: dto.binId,
      type: dto.type,
      severity,
      message: dto.message,
      isResolved: false,
      isAcknowledged: false,
      triggeredAt: new Date(),
    });

    const saved = await this.alertRepository.save(alert);
    saved.bin = bin;
    return saved;
  }

  async resolve(
    alertId: string,
    user: RequestUser,
    dto?: ResolveAlertDto,
  ): Promise<Alert> {
    const alert = await this.alertRepository.findOne({
      where: { id: alertId },
      relations: { bin: true },
    });

    if (!alert) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    // Owner cannot resolve admin-only alerts
    if (
      user.role !== UserRole.SUPER_ADMIN &&
      alert.type === AlertType.MAINTENANCE_REQUESTED
    ) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    // Admin cannot resolve owner-directed maintenance updates
    if (
      user.role === UserRole.SUPER_ADMIN &&
      alert.type === AlertType.MAINTENANCE_UPDATED
    ) {
      throw new ForbiddenException(
        'This alert is intended for the bin owner and cannot be resolved by an administrator.',
      );
    }

    // Owner can only resolve alerts of their own bins
    if (
      user.role !== UserRole.SUPER_ADMIN &&
      alert.bin.ownerId !== user.userId
    ) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    const updateData: Partial<Alert> = {
      isResolved: true,
      resolvedAt: new Date(),
      resolvedBy: user.userId,
    };
    if (dto?.resolutionNotes !== undefined) {
      updateData.resolutionNotes = dto.resolutionNotes;
    }

    await this.alertRepository.update({ id: alertId }, updateData);

    const updated = await this.alertRepository.findOne({
      where: { id: alertId },
      relations: { bin: true },
    });

    return updated!;
  }

  async acknowledge(
    alertId: string,
    user: RequestUser,
    dto?: AcknowledgeAlertDto,
  ): Promise<Alert> {
    const alert = await this.alertRepository.findOne({
      where: { id: alertId },
      relations: { bin: true },
    });

    if (!alert) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    if (
      user.role !== UserRole.SUPER_ADMIN &&
      (alert.bin?.ownerId !== user.userId ||
        alert.type === AlertType.MAINTENANCE_REQUESTED)
    ) {
      throw new NotFoundException(`Alert with id "${alertId}" not found`);
    }

    if (
      user.role === UserRole.SUPER_ADMIN &&
      alert.type === AlertType.MAINTENANCE_UPDATED
    ) {
      throw new ForbiddenException(
        'This alert is intended for the bin owner and cannot be acknowledged by an administrator.',
      );
    }

    const result = await this.alertRepository.update(
      { id: alertId, isAcknowledged: false },
      {
        isAcknowledged: true,
        acknowledgedAt: new Date(),
        acknowledgedBy: user.userId,
        acknowledgementNote: dto?.note ?? null,
      },
    );

    if (result.affected === 0) {
      throw new BadRequestException('Alert is already acknowledged.');
    }

    return this.alertRepository.findOneOrFail({
      where: { id: alertId },
      relations: { bin: true },
    });
  }

  async batchAcknowledge(
    dto: BatchAcknowledgeAlertsDto,
    user: RequestUser,
  ): Promise<{ count: number; message: string }> {
    if (!dto.ids?.length) {
      return {
        count: 0,
        message: 'Successfully acknowledged 0 alert(s).',
      };
    }

    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .where('alert.id IN (:...ids)', { ids: dto.ids })
      .andWhere('alert.isAcknowledged = false');

    if (user.role !== UserRole.SUPER_ADMIN) {
      query
        .andWhere('bin.ownerId = :ownerId', { ownerId: user.userId })
        .andWhere('alert.type != :adminOnlyType', {
          adminOnlyType: AlertType.MAINTENANCE_REQUESTED,
        });
    } else {
      query.andWhere('alert.type != :ownerOnlyType', {
        ownerOnlyType: AlertType.MAINTENANCE_UPDATED,
      });
    }

    const alerts = await query.getMany();

    if (alerts.length === 0) {
      return {
        count: 0,
        message: 'Successfully acknowledged 0 alert(s).',
      };
    }

    const result = await this.alertRepository.update(
      { id: In(alerts.map((a) => a.id)), isAcknowledged: false },
      {
        isAcknowledged: true,
        acknowledgedAt: new Date(),
        acknowledgedBy: user.userId,
      },
    );

    const count = result.affected ?? 0;
    return {
      count,
      message: `Successfully acknowledged ${count} alert(s).`,
    };
  }

  async bulkResolve(
    dto: BulkResolveAlertsDto,
    user: RequestUser,
  ): Promise<{ resolvedCount: number; message: string }> {
    if (!dto.alertIds?.length && !dto.binId) {
      throw new BadRequestException(
        'Please provide either alertIds array or a binId to bulk resolve alerts.',
      );
    }

    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .where('alert.isResolved = false');

    if (user.role !== UserRole.SUPER_ADMIN) {
      // Owner: only own bins, exclude admin-only alerts
      query
        .andWhere('bin.ownerId = :ownerId', { ownerId: user.userId })
        .andWhere('alert.type != :adminOnlyType', {
          adminOnlyType: AlertType.MAINTENANCE_REQUESTED,
        });
    } else {
      // Admin: exclude owner-directed maintenance updates
      query.andWhere('alert.type != :ownerOnlyType', {
        ownerOnlyType: AlertType.MAINTENANCE_UPDATED,
      });
    }

    if (dto.binId) {
      query.andWhere('alert.binId = :binId', { binId: dto.binId });
    }

    if (dto.alertIds?.length) {
      query.andWhere('alert.id IN (:...alertIds)', {
        alertIds: dto.alertIds,
      });
    }

    const activeAlerts = await query.getMany();

    if (activeAlerts.length === 0) {
      return {
        resolvedCount: 0,
        message: 'No active unresolved alerts found matching the criteria.',
      };
    }

    const now = new Date();
    const alertIdsToUpdate = activeAlerts.map((a) => a.id);

    const updateResult = await this.alertRepository.update(
      {
        id: In(alertIdsToUpdate),
        isResolved: false,
      },
      {
        isResolved: true,
        resolvedAt: now,
        resolvedBy: user.userId,
        resolutionNotes: dto.resolutionNotes || null,
      },
    );

    const resolvedCount = updateResult.affected ?? 0;

    return {
      resolvedCount,
      message: `Successfully resolved ${resolvedCount} alert(s).`,
    };
  }

  async exportAlerts(
    dto: ExportAlertsDto,
    user: RequestUser,
  ): Promise<{
    format: ExportFormat;
    data: string | Alert[];
    filename: string;
    contentType: string;
    totalCount: number;
  }> {
    const query = this.buildFilteredQuery(dto, user);
    query.orderBy('alert.triggeredAt', 'DESC');

    if (dto.offset !== undefined && dto.offset > 0) {
      query.skip(dto.offset);
    }
    if (dto.limit !== undefined && dto.limit > 0) {
      query.take(dto.limit);
    }

    const alerts = await query.getMany();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    if (dto.format === ExportFormat.JSON) {
      return {
        format: ExportFormat.JSON,
        data: alerts,
        filename: `alerts-export-${timestamp}.json`,
        contentType: 'application/json',
        totalCount: alerts.length,
      };
    }

    const headers = [
      'Alert ID',
      'Bin ID',
      'Bin Name',
      'Location',
      'Type',
      'Severity',
      'Message',
      'Status',
      'Triggered At',
      'Resolved At',
      'Resolved By',
      'Resolution Notes',
    ];

    const escapeCsv = (
      str: string | number | boolean | null | undefined,
    ): string => {
      if (str === null || str === undefined) return '""';
      const val = String(str).replace(/"/g, '""');
      return `"${val}"`;
    };

    const rows = alerts.map((a) => [
      escapeCsv(a.id),
      escapeCsv(a.binId),
      escapeCsv(a.bin ? a.bin.name : ''),
      escapeCsv(a.bin ? a.bin.locationName || '' : ''),
      escapeCsv(a.type),
      escapeCsv(a.severity),
      escapeCsv(a.message),
      escapeCsv(a.isResolved ? 'Resolved' : 'Unresolved'),
      escapeCsv(a.triggeredAt ? new Date(a.triggeredAt).toISOString() : ''),
      escapeCsv(a.resolvedAt ? new Date(a.resolvedAt).toISOString() : ''),
      escapeCsv(a.resolvedBy || ''),
      escapeCsv(a.resolutionNotes || ''),
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\n');

    return {
      format: ExportFormat.CSV,
      data: csvContent,
      filename: `alerts-export-${timestamp}.csv`,
      contentType: 'text/csv',
      totalCount: alerts.length,
    };
  }
}
