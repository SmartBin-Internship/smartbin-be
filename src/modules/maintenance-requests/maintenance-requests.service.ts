import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  MaintenanceRequest,
  MaintenanceStatus,
} from './entities/maintenance-request.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { QueryMaintenanceRequestDto } from './dto/query-maintenance-request.dto';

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

    const request = this.maintenanceRepo.create({
      ...dto,
      reportedBy,
    });
    return this.maintenanceRepo.save(request);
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
      // The bin no longer exists at all — surface a clear error instead of crashing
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
    const request = await this.maintenanceRepo.findOne({ where: { id } });
    if (!request) {
      throw new NotFoundException(`Maintenance request "${id}" not found`);
    }

    // Finding 3 — enforce pending → in_progress → completed only
    if (dto.status && dto.status !== request.status) {
      const allowedNext = ALLOWED_TRANSITIONS[request.status];
      if (!allowedNext.includes(dto.status)) {
        throw new BadRequestException(
          `Cannot change status from "${request.status}" to "${dto.status}"`,
        );
      }
    }

    Object.assign(request, dto);
    return this.maintenanceRepo.save(request);
  }
}
