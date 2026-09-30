import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  In,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import { Alert } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  MaintenanceRequest,
  MaintenanceStatus,
} from '../maintenance-requests/entities/maintenance-request.entity';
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
import {
  assertDistrictJurisdiction,
  buildDistrictWhereClause,
} from '../../common/utils/district-jurisdiction.util';
import { WebsocketService } from '../websocket/websocket.service';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import { SettingCategory } from '../system-settings/enums/setting-category.enum';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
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
  acknowledgedAlerts: number;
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

    @InjectRepository(MaintenanceRequest)
    private readonly maintenanceRepo: Repository<MaintenanceRequest>,

    private readonly dataSource: DataSource,

    @Optional()
    @InjectRepository(Gateway)
    private readonly gatewayRepository?: Repository<Gateway>,

    @Optional()
    private readonly websocketService?: WebsocketService,

    @Optional()
    private readonly systemSettingsService?: SystemSettingsService,
  ) {}

  /**
   * Used by other modules (bins simulator, maintenance create, gateways, etc.)
   */
  async createAlert(params: {
    binId?: string | null;
    gatewayId?: string | null;
    type: AlertType;
    message: string;
    severity?: AlertSeverity;
    maintenanceRequestId?: string | null;
  }): Promise<Alert> {
    const severity = params.severity ?? getDefaultSeverityForType(params.type);

    const alert = this.alertRepository.create({
      binId: params.binId ?? null,
      gatewayId: params.gatewayId ?? null,
      type: params.type,
      severity,
      message: params.message,
      isResolved: false,
      isAcknowledged: false,
      triggeredAt: new Date(),
      maintenanceRequestId: params.maintenanceRequestId ?? null,
    });

    return this.alertRepository.save(alert);
  }

  /**
   * Handle gateway online/offline status change:
   * - Evaluates system notification settings / triggers
   * - When offline: generates GATEWAY_OFFLINE alert (if not already active) and notifies admins
   * - When online: auto-resolves open GATEWAY_OFFLINE alerts and generates GATEWAY_ONLINE alert
   */
  async handleGatewayStatusChange(
    gateway: Gateway,
    isOnline: boolean,
  ): Promise<Alert | null> {
    let offlineAlertEnabled = true;
    let onlineAlertEnabled = true;
    let notifySuperAdmin = true;
    let notifySubAdmin = true;

    if (this.systemSettingsService) {
      try {
        const settings = await this.systemSettingsService.getCategory(
          SettingCategory.NOTIFICATIONS,
        );
        const values = settings?.values as Record<string, unknown> | undefined;
        if (values) {
          if (typeof values.gatewayOfflineAlert === 'boolean') {
            offlineAlertEnabled = values.gatewayOfflineAlert;
          }
          if (typeof values.gatewayOnlineAlert === 'boolean') {
            onlineAlertEnabled = values.gatewayOnlineAlert;
          }
          if (typeof values.notifySuperAdminGatewayAlerts === 'boolean') {
            notifySuperAdmin = values.notifySuperAdminGatewayAlerts;
          }
          if (typeof values.notifySubAdminGatewayAlerts === 'boolean') {
            notifySubAdmin = values.notifySubAdminGatewayAlerts;
          }
        }
      } catch {
        // Fallback to default enabled behavior
      }
    }

    const now = new Date();

    if (!isOnline) {
      // Gateway went offline
      if (!offlineAlertEnabled) {
        return null;
      }

      // Avoid duplicate unresolved gateway_offline alert
      const existingAlert = await this.alertRepository.findOne({
        where: {
          gatewayId: gateway.id,
          type: AlertType.GATEWAY_OFFLINE,
          isResolved: false,
        },
      });

      if (existingAlert) {
        return existingAlert;
      }

      const locationInfo = gateway.district ? ` in ${gateway.district}` : '';
      const lastSeenInfo = gateway.lastSeenAt
        ? ` Last seen at ${new Date(gateway.lastSeenAt).toISOString()}.`
        : '';
      const message = `Gateway "${gateway.name}" (${gateway.eui}) is offline${locationInfo}.${lastSeenInfo}`;

      const alert = this.alertRepository.create({
        gatewayId: gateway.id,
        binId: null,
        type: AlertType.GATEWAY_OFFLINE,
        severity: getDefaultSeverityForType(AlertType.GATEWAY_OFFLINE),
        message,
        isResolved: false,
        isAcknowledged: false,
        triggeredAt: now,
      });

      let savedAlert: Alert;
      try {
        savedAlert = await this.alertRepository.save(alert);
      } catch (error: unknown) {
        const dbErr = error as { code?: string };
        if (dbErr?.code === '23505') {
          const concurrentAlert = await this.alertRepository.findOne({
            where: {
              gatewayId: gateway.id,
              type: AlertType.GATEWAY_OFFLINE,
              isResolved: false,
            },
          });
          if (concurrentAlert) {
            return concurrentAlert;
          }
        }
        throw error;
      }
      savedAlert.gateway = gateway;

      // Broadcast live WebSocket notifications
      if (this.websocketService) {
        const payload = {
          id: savedAlert.id,
          gatewayId: gateway.id,
          binId: null,
          type: savedAlert.type,
          severity: savedAlert.severity,
          message: savedAlert.message,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: savedAlert.triggeredAt.toISOString(),
          district: gateway.district ?? null,
          gateway: {
            id: gateway.id,
            name: gateway.name,
            eui: gateway.eui,
            district: gateway.district ?? null,
            locationName: gateway.locationName ?? null,
          },
        };

        if (notifySuperAdmin) {
          this.websocketService.emitToSuperAdmins('alert:created', payload);
        }
        if (notifySubAdmin && gateway.district) {
          this.websocketService.emitToDistrict(
            gateway.district,
            'alert:created',
            payload,
          );
        }
      }

      return savedAlert;
    } else {
      // Gateway is back online
      // 1. Auto-resolve any existing unresolved offline alerts
      const openOfflineAlerts = await this.alertRepository.find({
        where: {
          gatewayId: gateway.id,
          type: AlertType.GATEWAY_OFFLINE,
          isResolved: false,
        },
      });

      for (const openAlert of openOfflineAlerts) {
        openAlert.isResolved = true;
        openAlert.resolvedAt = now;
        openAlert.resolutionNotes =
          'Auto-resolved: Gateway reconnected and is back online.';
        await this.alertRepository.save(openAlert);

        if (this.websocketService) {
          const updatePayload = {
            id: openAlert.id,
            gatewayId: gateway.id,
            binId: null,
            type: openAlert.type,
            severity: openAlert.severity,
            message: openAlert.message,
            isResolved: true,
            isAcknowledged: openAlert.isAcknowledged,
            resolvedAt: now.toISOString(),
            resolutionNotes: openAlert.resolutionNotes,
            district: gateway.district ?? null,
          };

          if (notifySuperAdmin) {
            this.websocketService.emitToSuperAdmins(
              'alert:updated',
              updatePayload,
            );
          }
          if (notifySubAdmin && gateway.district) {
            this.websocketService.emitToDistrict(
              gateway.district,
              'alert:updated',
              updatePayload,
            );
          }
        }
      }

      // 2. Auto-resolve any prior unresolved GATEWAY_ONLINE alerts to prevent unbounded accumulation
      const priorOnlineAlerts = await this.alertRepository.find({
        where: {
          gatewayId: gateway.id,
          type: AlertType.GATEWAY_ONLINE,
          isResolved: false,
        },
      });

      for (const priorAlert of priorOnlineAlerts) {
        priorAlert.isResolved = true;
        priorAlert.resolvedAt = now;
        priorAlert.resolutionNotes =
          'Auto-resolved: superseded by a newer gateway recovery event.';
        await this.alertRepository.save(priorAlert);

        if (this.websocketService) {
          const updatePayload = {
            id: priorAlert.id,
            gatewayId: gateway.id,
            binId: null,
            type: priorAlert.type,
            severity: priorAlert.severity,
            message: priorAlert.message,
            isResolved: true,
            isAcknowledged: priorAlert.isAcknowledged,
            resolvedAt: now.toISOString(),
            resolutionNotes: priorAlert.resolutionNotes,
            district: gateway.district ?? null,
          };

          if (notifySuperAdmin) {
            this.websocketService.emitToSuperAdmins(
              'alert:updated',
              updatePayload,
            );
          }
          if (notifySubAdmin && gateway.district) {
            this.websocketService.emitToDistrict(
              gateway.district,
              'alert:updated',
              updatePayload,
            );
          }
        }
      }

      // 3. Generate formal GATEWAY_ONLINE alert if enabled (notification-only, immediately resolved)
      if (!onlineAlertEnabled) {
        return null;
      }

      const locationInfo = gateway.district ? ` in ${gateway.district}` : '';
      const message = `Gateway "${gateway.name}" (${gateway.eui}) is back online${locationInfo}.`;

      const onlineAlert = this.alertRepository.create({
        gatewayId: gateway.id,
        binId: null,
        type: AlertType.GATEWAY_ONLINE,
        severity: getDefaultSeverityForType(AlertType.GATEWAY_ONLINE),
        message,
        isResolved: true,
        isAcknowledged: false,
        triggeredAt: now,
        resolvedAt: now,
        resolutionNotes:
          'Notification-only: gateway recovery event auto-resolved on creation.',
      });

      const savedOnlineAlert = await this.alertRepository.save(onlineAlert);
      savedOnlineAlert.gateway = gateway;

      if (this.websocketService) {
        const payload = {
          id: savedOnlineAlert.id,
          gatewayId: gateway.id,
          binId: null,
          type: savedOnlineAlert.type,
          severity: savedOnlineAlert.severity,
          message: savedOnlineAlert.message,
          isResolved: true,
          isAcknowledged: false,
          triggeredAt: savedOnlineAlert.triggeredAt.toISOString(),
          resolvedAt: savedOnlineAlert.resolvedAt
            ? savedOnlineAlert.resolvedAt.toISOString()
            : now.toISOString(),
          district: gateway.district ?? null,
          gateway: {
            id: gateway.id,
            name: gateway.name,
            eui: gateway.eui,
            district: gateway.district ?? null,
            locationName: gateway.locationName ?? null,
          },
        };

        if (notifySuperAdmin) {
          this.websocketService.emitToSuperAdmins('alert:created', payload);
        }
        if (notifySubAdmin && gateway.district) {
          this.websocketService.emitToDistrict(
            gateway.district,
            'alert:created',
            payload,
          );
        }
      }

      return savedOnlineAlert;
    }
  }

  /**
   * Resolve NULL links safely.
   * If exactly one open request exists for the bin, attach it.
   * Otherwise throw — do not leave request pending while resolving the alert.
   */
  private async ensureMaintenanceLink(
    alert: Alert,
    manager: EntityManager,
  ): Promise<string> {
    if (alert.maintenanceRequestId) {
      return alert.maintenanceRequestId;
    }

    const openRequests = await manager
      .createQueryBuilder(MaintenanceRequest, 'request')
      .where('request.binId = :binId', { binId: alert.binId })
      .andWhere('request.status IN (:...open)', {
        open: [MaintenanceStatus.PENDING, MaintenanceStatus.IN_PROGRESS],
      })
      .orderBy('request.createdAt', 'DESC')
      .getMany();

    if (openRequests.length === 1) {
      alert.maintenanceRequestId = openRequests[0].id;
      await manager.save(alert);
      return openRequests[0].id;
    }

    throw new BadRequestException(
      'This maintenance alert is not linked to a maintenance request. ' +
        'Create a new request or backfill maintenance_request_id before acknowledge/resolve.',
    );
  }

  /**
   * Option B helper
   * - Acknowledge → pending must become in_progress (+ owner alert)
   * - Resolve → must already be in_progress → completed (+ owner alert)
   *   (no silent pending → completed double-step)
   */
  private async syncMaintenanceFromAlert(
    alert: Alert,
    nextStatus: MaintenanceStatus,
    manager: EntityManager,
  ): Promise<void> {
    if (alert.type !== AlertType.MAINTENANCE_REQUESTED) return;

    const requestId = await this.ensureMaintenanceLink(alert, manager);

    const request = await manager
      .createQueryBuilder(MaintenanceRequest, 'request')
      .setLock('pessimistic_write')
      .where('request.id = :id', { id: requestId })
      .getOne();

    if (!request) {
      throw new BadRequestException(
        `Linked maintenance request "${requestId}" was not found.`,
      );
    }

    if (nextStatus === MaintenanceStatus.IN_PROGRESS) {
      if (request.status !== MaintenanceStatus.PENDING) {
        return; // already moved — idempotent
      }
    }

    if (nextStatus === MaintenanceStatus.COMPLETED) {
      if (request.status === MaintenanceStatus.PENDING) {
        throw new BadRequestException(
          'Acknowledge the maintenance alert first (request must be in_progress before resolve).',
        );
      }
      if (request.status !== MaintenanceStatus.IN_PROGRESS) {
        return;
      }
    }

    if (request.status === nextStatus) return;

    request.status = nextStatus;
    await manager.save(request);

    const bin =
      alert.bin ??
      (alert.binId
        ? await manager.findOne(SmartBin, { where: { id: alert.binId } })
        : null);
    const binName = bin?.name || alert.binId || 'Smart Bin';
    const statusLabel =
      nextStatus === MaintenanceStatus.IN_PROGRESS
        ? 'In Progress'
        : 'Completed';

    const ownerAlert = manager.create(Alert, {
      binId: alert.binId,
      type: AlertType.MAINTENANCE_UPDATED,
      severity: getDefaultSeverityForType(AlertType.MAINTENANCE_UPDATED),
      message: `Your maintenance request for bin "${binName}" is now ${statusLabel}`,
      isResolved: false,
      isAcknowledged: false,
      triggeredAt: new Date(),
      maintenanceRequestId: request.id,
    });
    await manager.save(ownerAlert);
  }

  private buildFilteredQuery(
    dto: {
      status?: AlertStatusFilter;
      type?: AlertType;
      severity?: string | AlertSeverity;
      category?: AlertCategoryFilter;
      binId?: string;
      gatewayId?: string;
      excludeGateways?: boolean;
      search?: string;
      startDate?: string;
      endDate?: string;
    },
    user: RequestUser,
  ): SelectQueryBuilder<Alert> {
    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .leftJoinAndSelect('bin.owner', 'binOwner')
      .leftJoinAndSelect('bin.status', 'binStatus')
      .leftJoinAndSelect('alert.gateway', 'gateway');

    if (user.role === UserRole.OWNER) {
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

    if (user.role === UserRole.SUB_ADMIN) {
      const distClause = buildDistrictWhereClause(
        'COALESCE(bin.district, gateway.district)',
        'subAdminDist',
        user.district,
      );
      if (distClause) {
        query.andWhere(distClause.sql, distClause.params);
      } else {
        query.andWhere('1 = 0');
      }
    }

    if (
      dto.status === AlertStatusFilter.ACTIVE ||
      dto.status === AlertStatusFilter.UNRESOLVED
    ) {
      query.andWhere('alert.isResolved = false');
    } else if (dto.status === AlertStatusFilter.NEW) {
      query.andWhere(
        'alert.isResolved = false AND alert.isAcknowledged = false',
      );
    } else if (
      dto.status === AlertStatusFilter.ACK ||
      dto.status === AlertStatusFilter.ACKNOWLEDGED
    ) {
      query.andWhere(
        'alert.isResolved = false AND alert.isAcknowledged = true',
      );
    } else if (dto.status === AlertStatusFilter.RESOLVED) {
      query.andWhere('alert.isResolved = true');
    }

    if (dto.type) {
      query.andWhere('alert.type = :type', { type: dto.type });
    }

    if (dto.severity) {
      const sev = String(dto.severity).toLowerCase();
      if (sev === 'critical') {
        query.andWhere('alert.severity IN (:...criticalSevs)', {
          criticalSevs: [AlertSeverity.CRITICAL, AlertSeverity.HIGH],
        });
      } else if (sev === 'warning' || sev === 'medium') {
        query.andWhere('alert.severity = :warnSev', {
          warnSev: AlertSeverity.MEDIUM,
        });
      } else if (sev === 'info' || sev === 'low') {
        query.andWhere('alert.severity = :infoSev', {
          infoSev: AlertSeverity.LOW,
        });
      } else {
        query.andWhere('alert.severity = :severity', {
          severity: dto.severity,
        });
      }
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
            connectivityTypes: [
              AlertType.BIN_OFFLINE,
              AlertType.BATTERY_LOW,
              AlertType.GATEWAY_OFFLINE,
              AlertType.GATEWAY_ONLINE,
            ],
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

    if (dto.gatewayId) {
      query.andWhere('alert.gatewayId = :gatewayId', {
        gatewayId: dto.gatewayId,
      });
    }

    if (
      dto.excludeGateways === true ||
      (dto.excludeGateways as unknown) === 'true'
    ) {
      query.andWhere('alert.gatewayId IS NULL');
    }

    if (dto.search && dto.search.trim() !== '') {
      const searchTerm = `%${dto.search.trim().toLowerCase()}%`;
      query.andWhere(
        '(LOWER(bin.name) LIKE :search OR LOWER(bin.locationName) LIKE :search OR LOWER(gateway.name) LIKE :search OR LOWER(gateway.locationName) LIKE :search OR LOWER(gateway.eui) LIKE :search OR LOWER(alert.message) LIKE :search)',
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
        query.orderBy('COALESCE(bin.name, gateway.name)', sortOrder);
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
      meta: { total, page, limit, totalPages },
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
    const totalAlerts = await this.buildFilteredQuery({}, user).getCount();

    const unresolvedAlerts = await this.buildFilteredQuery(
      { status: AlertStatusFilter.UNRESOLVED },
      user,
    ).getCount();

    const acknowledgedAlerts = await this.buildFilteredQuery(
      { status: AlertStatusFilter.ACK },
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
      (typeCountMap[AlertType.BATTERY_LOW] || 0) +
      (typeCountMap[AlertType.GATEWAY_OFFLINE] || 0) +
      (typeCountMap[AlertType.GATEWAY_ONLINE] || 0);
    const hardware = typeCountMap[AlertType.SENSOR_FAULT] || 0;
    const incident =
      (typeCountMap[AlertType.DAMAGE_REPORTED] || 0) +
      (typeCountMap[AlertType.MAINTENANCE_REQUESTED] || 0) +
      (typeCountMap[AlertType.MAINTENANCE_UPDATED] || 0);

    return {
      totalAlerts,
      unresolvedAlerts,
      resolvedAlerts,
      acknowledgedAlerts,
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

  async create(dto: CreateAlertDto, user: RequestUser): Promise<Alert> {
    const bin = await this.binRepository.findOne({
      where: { id: dto.binId },
    });

    if (!bin) {
      throw new NotFoundException(`SmartBin with id "${dto.binId}" not found`);
    }

    if (user.role === UserRole.OWNER && bin.ownerId !== user.userId) {
      throw new ForbiddenException(
        'You can only report alerts or incidents for bins you own',
      );
    }

    if (user.role === UserRole.SUB_ADMIN) {
      assertDistrictJurisdiction(
        user,
        bin.district,
        bin.locationName,
        'report incident for bin',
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

  /**
   * PATCH /alerts/:id/resolve
   * - Auth checks run before the already-resolved check
   * - Maintenance resolve requires in_progress
   * - Bin lookup uses withDeleted so a soft-deleted (or missing) bin is
   *   rejected instead of silently skipped and acted on anyway.
   */
  async resolve(
    alertId: string,
    user: RequestUser,
    dto?: ResolveAlertDto,
  ): Promise<Alert> {
    const { saved, ownerId, maintenanceStatusChanged } =
      await this.dataSource.transaction(async (manager) => {
        const alert = await manager
          .createQueryBuilder(Alert, 'alert')
          .setLock('pessimistic_write')
          .where('alert.id = :id', { id: alertId })
          .getOne();

        if (!alert) {
          throw new NotFoundException(`Alert with id "${alertId}" not found`);
        }

        // Distinguish "bin missing entirely" (data integrity problem) from
        // "bin exists but soft-deleted" (valid state, but alert actions must
        // not proceed) — reject both instead of silently continuing with
        // alert.bin left undefined.
        if (alert.binId) {
          const bin = await manager.findOne(SmartBin, {
            where: { id: alert.binId },
            withDeleted: true,
          });

          if (!bin) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (bin.deletedAt) {
            throw new BadRequestException(
              'This bin has been deleted. Alert actions are no longer available for it.',
            );
          }

          alert.bin = bin;

          // Auth checks
          if (
            user.role === UserRole.OWNER &&
            alert.type === AlertType.MAINTENANCE_REQUESTED
          ) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (
            user.role !== UserRole.OWNER &&
            alert.type === AlertType.MAINTENANCE_UPDATED
          ) {
            throw new ForbiddenException(
              'This alert is intended for the bin owner and cannot be resolved by an administrator or technician.',
            );
          }

          if (
            user.role === UserRole.OWNER &&
            alert.bin?.ownerId !== user.userId
          ) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (user.role === UserRole.SUB_ADMIN) {
            assertDistrictJurisdiction(
              user,
              bin.district,
              bin.locationName,
              'resolve alert',
            );
          }
        } else if (alert.gatewayId) {
          if (user.role === UserRole.OWNER) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          const gateway = await manager.findOne(Gateway, {
            where: { id: alert.gatewayId },
            withDeleted: true,
          });

          if (!gateway) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (gateway.deletedAt) {
            throw new BadRequestException(
              'This gateway has been deleted. Alert actions are no longer available for it.',
            );
          }

          alert.gateway = gateway;

          if (user.role === UserRole.SUB_ADMIN) {
            assertDistrictJurisdiction(
              user,
              gateway.district,
              gateway.locationName,
              'resolve alert',
            );
          }
        } else {
          throw new NotFoundException(`Alert with id "${alertId}" not found`);
        }

        if (alert.isResolved) {
          throw new BadRequestException('Alert is already resolved.');
        }

        alert.isResolved = true;
        alert.resolvedAt = new Date();
        alert.resolvedBy = user.userId;
        if (dto?.resolutionNotes !== undefined) {
          alert.resolutionNotes = dto.resolutionNotes;
        }
        await manager.save(alert);

        if (
          user.role !== UserRole.OWNER &&
          alert.type === AlertType.MAINTENANCE_REQUESTED
        ) {
          await this.syncMaintenanceFromAlert(
            alert,
            MaintenanceStatus.COMPLETED,
            manager,
          );
        }

        if (this.websocketService) {
          const district =
            alert.bin?.district || alert.gateway?.district || null;
          const updatePayload = {
            id: alert.id,
            binId: alert.binId ?? null,
            gatewayId: alert.gatewayId ?? null,
            type: alert.type,
            severity: alert.severity,
            message: alert.message,
            isResolved: true,
            isAcknowledged: alert.isAcknowledged,
            resolvedAt: alert.resolvedAt
              ? alert.resolvedAt.toISOString()
              : null,
            resolutionNotes: alert.resolutionNotes ?? null,
            district,
          };

          this.websocketService.emitToSuperAdmins(
            'alert:updated',
            updatePayload,
          );
          if (district) {
            this.websocketService.emitToDistrict(
              district,
              'alert:updated',
              updatePayload,
            );
          }
          if (alert.bin?.ownerId) {
            this.websocketService.emitToOwner(
              alert.bin.ownerId,
              'alert:updated',
              updatePayload,
            );
          }
        }

        const savedAlert = await manager.findOneOrFail(Alert, {
          where: { id: alertId },
          relations: { bin: true, gateway: true },
        });

        return {
          saved: savedAlert,
          ownerId: alert.bin?.ownerId ?? null,
          maintenanceStatusChanged:
            user.role !== UserRole.OWNER &&
            alert.type === AlertType.MAINTENANCE_REQUESTED,
        };
      });

    if (maintenanceStatusChanged && ownerId) {
      this.websocketService?.emitToOwner(ownerId, 'maintenance-updated', {
        id: saved.maintenanceRequestId,
        status: MaintenanceStatus.COMPLETED,
      });
    }

    return saved;
  }

  /**
   * POST /alerts/:id/ack
   * Same withDeleted + reject-on-deleted-bin fix as resolve().
   */
  async acknowledge(
    alertId: string,
    user: RequestUser,
    dto?: AcknowledgeAlertDto,
  ): Promise<Alert> {
    const { saved, ownerId, maintenanceStatusChanged } =
      await this.dataSource.transaction(async (manager) => {
        const alert = await manager
          .createQueryBuilder(Alert, 'alert')
          .setLock('pessimistic_write')
          .where('alert.id = :id', { id: alertId })
          .getOne();

        if (!alert) {
          throw new NotFoundException(`Alert with id "${alertId}" not found`);
        }

        if (alert.binId) {
          const bin = await manager.findOne(SmartBin, {
            where: { id: alert.binId },
            withDeleted: true,
          });

          if (!bin) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (bin.deletedAt) {
            throw new BadRequestException(
              'This bin has been deleted. Alert actions are no longer available for it.',
            );
          }

          alert.bin = bin;

          if (
            user.role === UserRole.OWNER &&
            (alert.bin?.ownerId !== user.userId ||
              alert.type === AlertType.MAINTENANCE_REQUESTED)
          ) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (
            user.role !== UserRole.OWNER &&
            alert.type === AlertType.MAINTENANCE_UPDATED
          ) {
            throw new ForbiddenException(
              'This alert is intended for the bin owner and cannot be acknowledged by an administrator or technician.',
            );
          }

          if (user.role === UserRole.SUB_ADMIN) {
            assertDistrictJurisdiction(
              user,
              bin.district,
              bin.locationName,
              'acknowledge alert',
            );
          }
        } else if (alert.gatewayId) {
          if (user.role === UserRole.OWNER) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          const gateway = await manager.findOne(Gateway, {
            where: { id: alert.gatewayId },
            withDeleted: true,
          });

          if (!gateway) {
            throw new NotFoundException(`Alert with id "${alertId}" not found`);
          }

          if (gateway.deletedAt) {
            throw new BadRequestException(
              'This gateway has been deleted. Alert actions are no longer available for it.',
            );
          }

          alert.gateway = gateway;

          if (user.role === UserRole.SUB_ADMIN) {
            assertDistrictJurisdiction(
              user,
              gateway.district,
              gateway.locationName,
              'acknowledge alert',
            );
          }
        } else {
          throw new NotFoundException(`Alert with id "${alertId}" not found`);
        }

        if (alert.isAcknowledged) {
          throw new BadRequestException('Alert is already acknowledged.');
        }

        alert.isAcknowledged = true;
        alert.acknowledgedAt = new Date();
        alert.acknowledgedBy = user.userId;
        alert.acknowledgementNote = dto?.note ?? null;
        await manager.save(alert);

        if (
          user.role !== UserRole.OWNER &&
          alert.type === AlertType.MAINTENANCE_REQUESTED
        ) {
          await this.syncMaintenanceFromAlert(
            alert,
            MaintenanceStatus.IN_PROGRESS,
            manager,
          );
        }

        if (this.websocketService) {
          const district =
            alert.bin?.district || alert.gateway?.district || null;
          const ackPayload = {
            id: alert.id,
            binId: alert.binId ?? null,
            gatewayId: alert.gatewayId ?? null,
            type: alert.type,
            severity: alert.severity,
            message: alert.message,
            isResolved: alert.isResolved,
            isAcknowledged: true,
            acknowledgedAt: alert.acknowledgedAt
              ? alert.acknowledgedAt.toISOString()
              : null,
            acknowledgementNote: alert.acknowledgementNote ?? null,
            district,
          };

          this.websocketService.emitToSuperAdmins('alert:updated', ackPayload);
          if (district) {
            this.websocketService.emitToDistrict(
              district,
              'alert:updated',
              ackPayload,
            );
          }
          if (alert.bin?.ownerId) {
            this.websocketService.emitToOwner(
              alert.bin.ownerId,
              'alert:updated',
              ackPayload,
            );
          }
        }

        const savedAlert = await manager.findOneOrFail(Alert, {
          where: { id: alertId },
          relations: { bin: true, gateway: true },
        });

        return {
          saved: savedAlert,
          ownerId: alert.bin?.ownerId ?? null,
          maintenanceStatusChanged:
            user.role !== UserRole.OWNER &&
            alert.type === AlertType.MAINTENANCE_REQUESTED,
        };
      });

    if (maintenanceStatusChanged && ownerId) {
      this.websocketService?.emitToOwner(ownerId, 'maintenance-updated', {
        id: saved.maintenanceRequestId,
        status: MaintenanceStatus.IN_PROGRESS,
      });
    }

    return saved;
  }

  /**
   * Reject bulk acknowledge if any id is maintenance_requested (no silent skip)
   */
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

    const selected = await this.alertRepository.find({
      where: { id: In(dto.ids) },
      select: { id: true, type: true },
    });

    const maintenanceIds = selected
      .filter((a) => a.type === AlertType.MAINTENANCE_REQUESTED)
      .map((a) => a.id);

    if (maintenanceIds.length > 0 && user.role !== UserRole.OWNER) {
      throw new BadRequestException(
        `Maintenance-request alerts must be acknowledged one-by-one via POST /alerts/:id/ack so the linked request moves to in_progress. Unsupported ids: ${maintenanceIds.join(', ')}`,
      );
    }

    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .leftJoinAndSelect('alert.gateway', 'gateway')
      .where('alert.id IN (:...ids)', { ids: dto.ids })
      .andWhere('alert.isAcknowledged = false');

    if (user.role === UserRole.OWNER) {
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

    if (user.role === UserRole.SUB_ADMIN) {
      const distClause = buildDistrictWhereClause(
        'COALESCE(bin.district, gateway.district)',
        'subAdminDist',
        user.district,
      );
      if (distClause) {
        query.andWhere(distClause.sql, distClause.params);
      } else {
        query.andWhere('1 = 0');
      }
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

    // Emit to each affected owner so their bell refreshes.
    const ownerIds = new Set(
      alerts
        .map((a) => a.bin?.ownerId)
        .filter((id): id is string => typeof id === 'string'),
    );
    for (const ownerId of ownerIds) {
      this.websocketService?.emitToOwner(ownerId, 'alerts-updated', {
        reason: 'alerts:batch-acknowledged',
        count,
      });
    }

    return {
      count,
      message: `Successfully acknowledged ${count} alert(s).`,
    };
  }

  async bulkResolve(
    dto: BulkResolveAlertsDto,
    user: RequestUser,
  ): Promise<{ resolvedCount: number; message: string }> {
    if (!dto.alertIds?.length && !dto.binId && !dto.gatewayId) {
      throw new BadRequestException(
        'Please provide either alertIds array, a binId, or a gatewayId to bulk resolve alerts.',
      );
    }

    if (dto.alertIds?.length && user.role !== UserRole.OWNER) {
      const selected = await this.alertRepository.find({
        where: { id: In(dto.alertIds) },
        select: { id: true, type: true },
      });
      const maintenanceIds = selected
        .filter((a) => a.type === AlertType.MAINTENANCE_REQUESTED)
        .map((a) => a.id);

      if (maintenanceIds.length > 0) {
        throw new BadRequestException(
          `Maintenance-request alerts must be resolved one-by-one via PATCH /alerts/:id/resolve after acknowledge. Unsupported ids: ${maintenanceIds.join(', ')}`,
        );
      }
    }

    const query = this.alertRepository
      .createQueryBuilder('alert')
      .leftJoinAndSelect('alert.bin', 'bin')
      .leftJoinAndSelect('alert.gateway', 'gateway')
      .where('alert.isResolved = false');

    if (user.role === UserRole.OWNER) {
      query
        .andWhere('bin.ownerId = :ownerId', { ownerId: user.userId })
        .andWhere('alert.type != :adminOnlyType', {
          adminOnlyType: AlertType.MAINTENANCE_REQUESTED,
        });
    } else {
      query.andWhere('alert.type != :ownerOnlyType', {
        ownerOnlyType: AlertType.MAINTENANCE_UPDATED,
      });
      query.andWhere('alert.type != :maintType', {
        maintType: AlertType.MAINTENANCE_REQUESTED,
      });
    }

    if (user.role === UserRole.SUB_ADMIN) {
      const distClause = buildDistrictWhereClause(
        'COALESCE(bin.district, gateway.district)',
        'subAdminDist',
        user.district,
      );
      if (distClause) {
        query.andWhere(distClause.sql, distClause.params);
      } else {
        query.andWhere('1 = 0');
      }
    }

    if (dto.binId) {
      query.andWhere('alert.binId = :binId', { binId: dto.binId });
    }

    if (dto.gatewayId) {
      query.andWhere('alert.gatewayId = :gatewayId', {
        gatewayId: dto.gatewayId,
      });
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

    // Emit to each affected owner so their bell refreshes.
    const ownerIds = new Set(
      activeAlerts
        .map((a) => a.bin?.ownerId)
        .filter((id): id is string => typeof id === 'string'),
    );
    for (const ownerId of ownerIds) {
      this.websocketService?.emitToOwner(ownerId, 'alerts-updated', {
        reason: 'alerts:bulk-resolved',
        count: resolvedCount,
      });
    }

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
      escapeCsv(a.binId || a.gatewayId || ''),
      escapeCsv(a.bin ? a.bin.name : a.gateway ? a.gateway.name : ''),
      escapeCsv(
        a.bin
          ? a.bin.locationName || ''
          : a.gateway
            ? a.gateway.locationName || ''
            : '',
      ),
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
