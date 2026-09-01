import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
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

const ALLOWED_TRANSITIONS: Record<MaintenanceStatus, MaintenanceStatus[]> = {
  [MaintenanceStatus.PENDING]: [MaintenanceStatus.IN_PROGRESS],
  [MaintenanceStatus.IN_PROGRESS]: [MaintenanceStatus.COMPLETED],
  [MaintenanceStatus.COMPLETED]: [],
};

@Injectable()
export class MaintenanceRequestsService {
  constructor(
    @InjectRepository(MaintenanceRequest)
    private readonly maintenanceRepo: Repository<MaintenanceRequest>,

    @InjectRepository(SmartBin)
    private readonly binRepo: Repository<SmartBin>,

    private readonly dataSource: DataSource,
  ) {}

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

      // Owner creates request → alert for Admin (linked to THIS request)
      const alert = manager.create(Alert, {
        binId: bin.id,
        type: AlertType.MAINTENANCE_REQUESTED,
        severity: getDefaultSeverityForType(AlertType.MAINTENANCE_REQUESTED),
        message: `Owner requested maintenance for bin "${bin.name}" (${dto.issueType})${
          dto.description ? `: ${dto.description}` : ''
        }`,
        isResolved: false,
        isAcknowledged: false,
        triggeredAt: new Date(),
        maintenanceRequestId: saved.id, // required for Option B
      });
      await manager.save(alert);

      return saved;
    });
  }

  async findAll(
    query: QueryMaintenanceRequestDto,
    currentUser: { userId: string; role: string },
  ): Promise<MaintenanceRequest[]> {
    if (!['owner', 'super_admin'].includes(currentUser.role)) {
      throw new ForbiddenException(
        'You do not have access to maintenance requests',
      );
    }

    const qb = this.maintenanceRepo
      .createQueryBuilder('request')
      .leftJoinAndSelect('request.bin', 'bin')
      .withDeleted();

    if (currentUser.role === 'owner') {
      qb.andWhere('bin.ownerId = :ownerId', { ownerId: currentUser.userId });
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
    return qb.getMany();
  }

  async findOne(
    id: string,
    currentUser: { userId: string; role: string },
  ): Promise<MaintenanceRequest> {
    if (!['owner', 'super_admin'].includes(currentUser.role)) {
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
      currentUser.role === 'owner' &&
      request.bin.ownerId !== currentUser.userId
    ) {
      throw new ForbiddenException(
        'You cannot view a request for a bin you do not own',
      );
    }

    return request;
  }

  async update(
    id: string,
    dto: UpdateMaintenanceRequestDto,
  ): Promise<MaintenanceRequest> {
    return this.dataSource.transaction(async (manager) => {
      // Lock only the maintenance_requests row (no relation join)
      const request = await manager
        .createQueryBuilder(MaintenanceRequest, 'request')
        .setLock('pessimistic_write')
        .where('request.id = :id', { id })
        .getOne();

      if (!request) {
        throw new NotFoundException(`Maintenance request "${id}" not found`);
      }

      const previousStatus = request.status;

      // enforce pending → in_progress → completed only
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

      // Admin updates status → alert for Owner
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
