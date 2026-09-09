import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, SelectQueryBuilder } from 'typeorm';
import { ActivityLog } from './entities/activity-log.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  ActivityLogSortBy,
  ActivityStatus,
  SortOrder,
} from './enums/activity-action.enum';
import { CreateActivityLogDto } from './dto/create-activity-log.dto';
import { QueryActivityLogsDto } from './dto/query-activity-logs.dto';
import {
  ExportActivityLogsDto,
  ExportFormat,
} from './dto/export-activity-logs.dto';
import {
  buildDistrictWhereClause,
  isMatchingDistrict,
} from '../../common/utils/district-jurisdiction.util';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface PaginatedActivityLogsResult {
  data: ActivityLog[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

export interface ActivityLogStatsResult {
  totalLogs: number;
  successfulLogs: number;
  failedLogs: number;
  logsToday: number;
  byResource: Record<string, number>;
  byAction: Record<string, number>;
}

@Injectable()
export class ActivityLogsService {
  constructor(
    @InjectRepository(ActivityLog)
    private readonly activityLogRepository: Repository<ActivityLog>,
  ) {}

  /**
   * Append an immutable audit trail entry.
   */
  async log(dto: CreateActivityLogDto): Promise<ActivityLog> {
    const entry = this.activityLogRepository.create({
      userId: dto.userId ?? null,
      userName: dto.userName ?? null,
      userEmail: dto.userEmail ?? null,
      userRole: dto.userRole ?? null,
      action: dto.action,
      resource: dto.resource,
      resourceId: dto.resourceId ?? null,
      district: dto.district ?? null,
      details: dto.details ?? null,
      metadata: dto.metadata ?? null,
      ipAddress: dto.ipAddress ?? null,
      userAgent: dto.userAgent ?? null,
      status: dto.status ?? ActivityStatus.SUCCESS,
      errorMessage: dto.errorMessage ?? null,
    });

    return this.activityLogRepository.save(entry);
  }

  /**
   * Helper to build filtered query with RBAC and district jurisdiction.
   */
  private buildFilteredQuery(
    dto: QueryActivityLogsDto,
    user: RequestUser,
  ): SelectQueryBuilder<ActivityLog> {
    if (
      user.role !== UserRole.SUPER_ADMIN &&
      user.role !== UserRole.SUB_ADMIN
    ) {
      throw new ForbiddenException(
        'Access denied: Only administrators can view activity audit logs.',
      );
    }

    const query = this.activityLogRepository.createQueryBuilder('log');

    // Sub-Admins are scoped to their municipal district or actions they performed
    if (user.role === UserRole.SUB_ADMIN) {
      const distClause = buildDistrictWhereClause(
        'log.district',
        'subAdminDist',
        user.district,
      );

      if (distClause) {
        query.andWhere(`(${distClause.sql} OR log.userId = :subAdminUserId)`, {
          ...distClause.params,
          subAdminUserId: user.userId,
        });
      } else {
        query.andWhere('log.userId = :subAdminUserId', {
          subAdminUserId: user.userId,
        });
      }
    }

    // Keyword search across text fields
    if (dto.search && dto.search.trim() !== '') {
      const searchTerm = `%${dto.search.trim().toLowerCase()}%`;
      query.andWhere(
        '(LOWER(log.action) LIKE :search OR LOWER(log.resource) LIKE :search OR LOWER(log.userName) LIKE :search OR LOWER(log.userEmail) LIKE :search OR LOWER(log.details) LIKE :search OR LOWER(log.resourceId) LIKE :search)',
        { search: searchTerm },
      );
    }

    if (dto.userId) {
      query.andWhere('log.userId = :userId', { userId: dto.userId });
    }

    if (dto.resource) {
      query.andWhere('LOWER(log.resource) = LOWER(:resource)', {
        resource: dto.resource.trim(),
      });
    }

    if (dto.action) {
      query.andWhere('LOWER(log.action) = LOWER(:action)', {
        action: dto.action.trim(),
      });
    }

    if (dto.status) {
      query.andWhere('log.status = :status', { status: dto.status });
    }

    if (dto.district && dto.district.trim() !== '') {
      const qDistClause = buildDistrictWhereClause(
        'log.district',
        'queryDist',
        dto.district,
      );
      if (qDistClause) {
        query.andWhere(qDistClause.sql, qDistClause.params);
      }
    }

    if (dto.startDate) {
      query.andWhere('log.createdAt >= :startDate', {
        startDate: new Date(dto.startDate),
      });
    }

    if (dto.endDate) {
      query.andWhere('log.createdAt <= :endDate', {
        endDate: new Date(dto.endDate),
      });
    }

    return query;
  }

  /**
   * Find paginated list of activity logs.
   */
  async findAll(
    queryDto: QueryActivityLogsDto,
    user: RequestUser,
  ): Promise<PaginatedActivityLogsResult> {
    const page = Math.max(1, queryDto.page ?? 1);
    const limit = Math.min(100, Math.max(1, queryDto.limit ?? 20));
    const skip = (page - 1) * limit;

    const query = this.buildFilteredQuery(queryDto, user);
    const sortOrder = queryDto.sortOrder === SortOrder.ASC ? 'ASC' : 'DESC';

    switch (queryDto.sortBy) {
      case ActivityLogSortBy.ACTION:
        query.orderBy('log.action', sortOrder);
        break;
      case ActivityLogSortBy.RESOURCE:
        query.orderBy('log.resource', sortOrder);
        break;
      case ActivityLogSortBy.USER_NAME:
        query.orderBy('log.userName', sortOrder);
        break;
      case ActivityLogSortBy.CREATED_AT:
      default:
        query.orderBy('log.createdAt', sortOrder);
        break;
    }

    query.skip(skip).take(limit);

    const [data, total] = await query.getManyAndCount();
    const totalPages = Math.ceil(total / limit) || 1;

    return {
      data,
      meta: { total, page, limit, totalPages },
    };
  }

  /**
   * Find single detailed activity log entry.
   */
  async findOne(id: string, user: RequestUser): Promise<ActivityLog> {
    const log = await this.activityLogRepository.findOne({
      where: { id },
    });

    if (!log) {
      throw new NotFoundException(`Activity log with id "${id}" not found`);
    }

    if (
      user.role !== UserRole.SUPER_ADMIN &&
      user.role !== UserRole.SUB_ADMIN
    ) {
      throw new ForbiddenException(
        'Access denied: Only administrators can view activity audit logs.',
      );
    }

    // Sub-Admin district check
    if (user.role === UserRole.SUB_ADMIN) {
      const authorized =
        log.userId === user.userId ||
        isMatchingDistrict(user.district, log.district);

      if (!authorized) {
        throw new ForbiddenException(
          'Access denied: You do not have jurisdiction over this activity log.',
        );
      }
    }

    return log;
  }

  /**
   * Get activity log statistics summary for monitoring.
   */
  async getStats(user: RequestUser): Promise<ActivityLogStatsResult> {
    const baseQuery = this.buildFilteredQuery({}, user);

    const totalLogs = await baseQuery.getCount();

    const successfulLogs = await this.buildFilteredQuery(
      { status: ActivityStatus.SUCCESS },
      user,
    ).getCount();

    const failedLogs = await this.buildFilteredQuery(
      { status: ActivityStatus.FAILED },
      user,
    ).getCount();

    // Logs today (since midnight)
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const logsToday = await this.buildFilteredQuery(
      { startDate: today.toISOString() },
      user,
    ).getCount();

    // Group by resource
    const rawResources = await this.buildFilteredQuery({}, user)
      .select('log.resource', 'resource')
      .addSelect('COUNT(log.id)', 'count')
      .groupBy('log.resource')
      .getRawMany<{ resource: string; count: string | number }>();

    const byResource: Record<string, number> = {};
    rawResources.forEach((row) => {
      if (row.resource) {
        byResource[row.resource] = Number(row.count || 0);
      }
    });

    // Group by action
    const rawActions = await this.buildFilteredQuery({}, user)
      .select('log.action', 'action')
      .addSelect('COUNT(log.id)', 'count')
      .groupBy('log.action')
      .getRawMany<{ action: string; count: string | number }>();

    const byAction: Record<string, number> = {};
    rawActions.forEach((row) => {
      if (row.action) {
        byAction[row.action] = Number(row.count || 0);
      }
    });

    return {
      totalLogs,
      successfulLogs,
      failedLogs,
      logsToday,
      byResource,
      byAction,
    };
  }

  /**
   * Export activity logs in CSV or JSON format.
   */
  async exportLogs(
    dto: ExportActivityLogsDto,
    user: RequestUser,
  ): Promise<{
    format: ExportFormat;
    data: string | ActivityLog[];
    filename: string;
    contentType: string;
    totalCount: number;
  }> {
    const query = this.buildFilteredQuery(dto, user);
    query.orderBy('log.createdAt', 'DESC');

    const limit = Math.min(1000, Math.max(1, dto.limit ?? 1000));
    query.take(limit);

    const logs = await query.getMany();
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    if (dto.format === ExportFormat.JSON) {
      return {
        format: ExportFormat.JSON,
        data: logs,
        filename: `activity-logs-export-${timestamp}.json`,
        contentType: 'application/json',
        totalCount: logs.length,
      };
    }

    const headers = [
      'Log ID',
      'Timestamp',
      'User Name',
      'User Email',
      'Role',
      'Action',
      'Resource',
      'Resource ID',
      'District',
      'Status',
      'Details',
      'IP Address',
      'Error Message',
    ];

    const escapeCsv = (
      str: string | number | boolean | null | undefined,
    ): string => {
      if (str === null || str === undefined) return '""';
      const val = String(str).replace(/"/g, '""');
      return `"${val}"`;
    };

    const rows = logs.map((l) => [
      escapeCsv(l.id),
      escapeCsv(l.createdAt ? new Date(l.createdAt).toISOString() : ''),
      escapeCsv(l.userName || ''),
      escapeCsv(l.userEmail || ''),
      escapeCsv(l.userRole || ''),
      escapeCsv(l.action),
      escapeCsv(l.resource),
      escapeCsv(l.resourceId || ''),
      escapeCsv(l.district || ''),
      escapeCsv(l.status),
      escapeCsv(l.details || ''),
      escapeCsv(l.ipAddress || ''),
      escapeCsv(l.errorMessage || ''),
    ]);

    const csvContent = [
      headers.join(','),
      ...rows.map((row) => row.join(',')),
    ].join('\n');

    return {
      format: ExportFormat.CSV,
      data: csvContent,
      filename: `activity-logs-export-${timestamp}.csv`,
      contentType: 'text/csv',
      totalCount: logs.length,
    };
  }
}
