import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import {
  MaintenanceRequest,
  MaintenanceStatus,
} from './entities/maintenance-request.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { QueryMaintenanceRequestDto } from './dto/query-maintenance-request.dto';
import { Alert } from '../alerts/entities/alert.entity';
import {
  AlertType,
  getDefaultSeverityForType,
} from '../../common/enums/alert-type.enum';
import { UserRole } from '../users/entities/user.entity';
import {
  buildDistrictWhereClause,
  isMatchingDistrict,
} from '../../common/utils/district-jurisdiction.util';

const ALLOWED_TRANSITIONS: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  [MaintenanceStatus.PENDING]: [MaintenanceStatus.IN_PROGRESS],
  [MaintenanceStatus.IN_PROGRESS]: [MaintenanceStatus.COMPLETED],
  [MaintenanceStatus.COMPLETED]: [],
};

export type MaintenanceRequestWithNotes = MaintenanceRequest & {
  resolutionNotes?: string | null;
  resolvedAt?: string | null;
};

@Injectable()
export class MaintenanceRequestsService {
  constructor(
    @InjectRepository(MaintenanceRequest)
    private readonly maintenanceRepo: Repository<MaintenanceRequest>,

    @InjectRepository(SmartBin)
    private readonly binRepo: Repository<SmartBin>,

    @InjectRepository(Alert)
    private readonly alertRepo: Repository<Alert>,

    private readonly dataSource: DataSource,
  ) {}

  /**
   * Owner cannot read maintenance_requested alerts.
   * Attach resolutionNotes from the linked alert onto the response.
   */
  private async attachAdminNotes(
    requests: MaintenanceRequest[],
  ): Promise<MaintenanceRequestWithNotes[]> {
    if (!requests.length) return [];

    const ids = requests.map((r) => r.id);
    const alerts = await this.alertRepo.find({
      where: {
        maintenanceRequestId: In(ids),
        type: AlertType.MAINTENANCE_REQUESTED,
      },
    });

    const byRequestId = new Map<string, Alert>();
    for (const alert of alerts) {
      if (alert.maintenanceRequestId) {
        byRequestId.set(alert.maintenanceRequestId, alert);
      }
    }

    return requests.map((r) => {
      const linked = byRequestId.get(r.id);
      return {
        ...r,
        resolutionNotes: linked?.resolutionNotes ?? null,
        resolvedAt: linked?.resolvedAt
          ? new Date(linked.resolvedAt).toISOString()
          : null,
      };
    });
  }

  async create(
    reportedBy: string,
    dto: CreateMaintenanceRequestDto,
  ): Promise<MaintenanceRequest> {
    const bin = await this.binRepo.findOne({ where: { id: dto.binId } });
    if (!bin) {
      throw new NotFoundException(`Bin with ID "${dto.binId}" not found`);
    }

    if (bin.ownerId !== reportedBy) {
      throw new ForbiddenException(
        'You can only submit requests for bins you own',
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const request = manager.create(MaintenanceRequest, {
        ...dto,
        reportedBy,
      });
      const saved = await manager.save(request);

      const alertMessage = dto.description?.trim()
        ? dto.description.trim()
        : `${dto.issueType.charAt(0).toUpperCase() + dto.issueType.slice(1)} issue`;

      const alert = manager.create(Alert, {
        binId: bin.id,
        type: AlertType.MAINTENANCE_REQUESTED,
        severity: getDefaultSeverityForType(AlertType.MAINTENANCE_REQUESTED),
        message: alertMessage,
        isResolved: false,
        isAcknowledged: false,
        triggeredAt: new Date(),
        maintenanceRequestId: saved.id,
      });
      await manager.save(alert);

      return saved;
    });
  }

  async findAll(
    query: QueryMaintenanceRequestDto,
    currentUser: { userId: string; role: UserRole; district?: string | null },
  ): Promise<MaintenanceRequest[]> {
    if (
      ![
        UserRole.OWNER,
        UserRole.SUPER_ADMIN,
        UserRole.SUB_ADMIN,
        UserRole.TECHNICIAN,
      ].includes(currentUser.role)
    ) {
      throw new ForbiddenException(
        'You do not have access to maintenance requests',
      );
    }

    const qb = this.maintenanceRepo
      .createQueryBuilder('request')
      .leftJoinAndSelect('request.bin', 'bin')
      .withDeleted();

    if (currentUser.role === UserRole.OWNER) {
      qb.andWhere('bin.ownerId = :ownerId', { ownerId: currentUser.userId });
    } else if (currentUser.role === UserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        currentUser.district,
      );
      if (!clause) {
        qb.andWhere('1 = 0');
      } else {
        qb.andWhere(clause.sql, clause.params);
      }
    }

    if (query.binId)
      qb.andWhere('request.binId = :binId', { binId: query.binId });
    if (query.reportedBy)
      qb.andWhere('request.reportedBy = :reportedBy', {
        reportedBy: query.reportedBy,
      });
    if (query.issueType)
      qb.andWhere('request.issueType = :issueType', {
        issueType: query.issueType,
      });
    if (query.status)
      qb.andWhere('request.status = :status', { status: query.status });

    qb.orderBy('request.createdAt', 'DESC');
    const rows = await qb.getMany();
    return this.attachAdminNotes(rows);
  }

  async findOne(
    id: string,
    currentUser: { userId: string; role: UserRole; district?: string | null },
  ): Promise<MaintenanceRequest> {
    if (
      ![
        UserRole.OWNER,
        UserRole.SUPER_ADMIN,
        UserRole.SUB_ADMIN,
        UserRole.TECHNICIAN,
      ].includes(currentUser.role)
    ) {
      throw new ForbiddenException(
        'You do not have access to maintenance requests',
      );
    }

    const request = await this.maintenanceRepo
      .createQueryBuilder('request')
      .leftJoinAndSelect('request.bin', 'bin')
      .withDeleted()
      .where('request.id = :id', { id })
      .getOne();

    if (!request) {
      throw new NotFoundException(`Maintenance request "${id}" not found`);
    }

    if (!request.bin) {
      throw new NotFoundException(
        'The bin associated with this request could not be found',
      );
    }

    if (
      currentUser.role === UserRole.OWNER &&
      request.bin.ownerId !== currentUser.userId
    ) {
      throw new ForbiddenException(
        'You cannot view a request for a bin you do not own',
      );
    }

    if (currentUser.role === UserRole.SUB_ADMIN) {
      if (!currentUser.district || !currentUser.district.trim()) {
        throw new NotFoundException(`Maintenance request "${id}" not found`);
      }
      if (!isMatchingDistrict(currentUser.district, request.bin.district)) {
        throw new NotFoundException(`Maintenance request "${id}" not found`);
      }
    }

    const [enriched] = await this.attachAdminNotes([request]);
    return enriched;
  }

  async update(
    id: string,
    dto: UpdateMaintenanceRequestDto,
    currentUser?: { userId: string; role: UserRole; district?: string | null },
  ): Promise<MaintenanceRequest> {
    return this.dataSource.transaction(async (manager) => {
      const request = await manager
        .createQueryBuilder(MaintenanceRequest, 'request')
        .setLock('pessimistic_write')
        .where('request.id = :id', { id })
        .getOne();

      if (!request) {
        throw new NotFoundException(`Maintenance request "${id}" not found`);
      }

      if (currentUser && currentUser.role === UserRole.SUB_ADMIN) {
        if (!currentUser.district || !currentUser.district.trim()) {
          throw new ForbiddenException(
            'Forbidden: Sub-Admin has no assigned district jurisdiction',
          );
        }
        const bin = await manager.findOne(SmartBin, {
          where: { id: request.binId },
          withDeleted: true,
        });
        if (!bin || !isMatchingDistrict(currentUser.district, bin.district)) {
          throw new ForbiddenException(
            `Forbidden: You do not have permission to update maintenance requests outside your designated district (${currentUser.district})`,
          );
        }
      }

      const previousStatus = request.status;

      if (dto.status && dto.status !== request.status) {
        const allowedNext = ALLOWED_TRANSITIONS[request.status];
        if (!allowedNext.includes(dto.status)) {
          throw new BadRequestException(
            `Cannot change status from "${request.status}" to "${dto.status}"`,
          );
        }
      }

      Object.assign(request, dto);
      const saved = await manager.save(request);

      // Admin/Technician updates status → alert for Owner
      if (
        dto.status &&
        dto.status !== previousStatus &&
        (dto.status === MaintenanceStatus.IN_PROGRESS ||
          dto.status === MaintenanceStatus.COMPLETED)
      ) {
        const bin = await manager.findOne(SmartBin, {
          where: { id: request.binId },
        });

        if (!bin) {
          throw new BadRequestException(
            'Cannot update maintenance status: the related bin has been deleted.',
          );
        }

        const binName = bin.name || request.binId;
        const statusLabel =
          dto.status === MaintenanceStatus.IN_PROGRESS
            ? 'In Progress'
            : 'Completed';

        const alert = manager.create(Alert, {
          binId: request.binId,
          type: AlertType.MAINTENANCE_UPDATED,
          severity: getDefaultSeverityForType(AlertType.MAINTENANCE_UPDATED),
          message: `Your maintenance request for bin "${binName}" is now ${statusLabel}`,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: new Date(),
          maintenanceRequestId: request.id,
        });
        await manager.save(alert);
      }

      return saved;
    });
  }
}
