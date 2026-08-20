import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { MaintenanceRequestsService } from './maintenance-requests.service';
import {
  MaintenanceRequest,
  MaintenanceStatus,
  MaintenanceIssueType,
} from './entities/maintenance-request.entity';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { SmartBin } from '../bins/entities/bin.entity';

describe('MaintenanceRequestsService', () => {
  let service: MaintenanceRequestsService;

  const mockQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    withDeleted: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
    getOne: jest.fn(),
  };

  const mockMaintenanceRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
  };

  const mockBinRepo = {
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMaintenanceRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MaintenanceRequestsService,
        {
          provide: getRepositoryToken(MaintenanceRequest),
          useValue: mockMaintenanceRepo,
        },
        {
          provide: getRepositoryToken(SmartBin),
          useValue: mockBinRepo,
        },
      ],
    }).compile();

    service = module.get<MaintenanceRequestsService>(
      MaintenanceRequestsService,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const dto: CreateMaintenanceRequestDto = {
      binId: 'bin-1',
      issueType: MaintenanceIssueType.HARDWARE,
      description: 'Broken hinge',
    };

    it('should create request when bin exists and belongs to owner', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-1',
      });
      mockMaintenanceRepo.create.mockReturnValue({
        id: 'req-1',
        ...dto,
        reportedBy: 'owner-1',
      });
      mockMaintenanceRepo.save.mockResolvedValue({
        id: 'req-1',
        ...dto,
        reportedBy: 'owner-1',
      });

      const res = await service.create('owner-1', dto);
      expect(res).toHaveProperty('id', 'req-1');
    });

    it('should throw NotFoundException if bin not found', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);
      await expect(service.create('owner-1', dto)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if bin is not owned by user', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'other-owner',
      });
      await expect(service.create('owner-1', dto)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('findAll', () => {
    it('should throw ForbiddenException if user has invalid role', async () => {
      await expect(
        service.findAll({}, { userId: 'u1', role: 'collector' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return list of requests for owner/super_admin with filters', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([{ id: 'req-1' }]);

      const res = await service.findAll(
        {
          binId: 'bin-1',
          reportedBy: 'u1',
          issueType: MaintenanceIssueType.HARDWARE,
          status: MaintenanceStatus.PENDING,
        },
        { userId: 'owner-1', role: 'owner' },
      );
      expect(res).toEqual([{ id: 'req-1' }]);
    });
  });

  describe('findOne', () => {
    it('should throw ForbiddenException if user role is not allowed', async () => {
      await expect(
        service.findOne('req-1', { userId: 'u1', role: 'collector' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if request not found', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(null);
      await expect(
        service.findOne('req-1', { userId: 'u1', role: 'super_admin' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if bin is missing', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({ id: 'req-1', bin: null });
      await expect(
        service.findOne('req-1', { userId: 'u1', role: 'super_admin' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if owner does not own the bin', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { ownerId: 'other-owner' },
      });
      await expect(
        service.findOne('req-1', { userId: 'owner-1', role: 'owner' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return request for authorized owner or super_admin', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { ownerId: 'owner-1' },
      });
      const res = await service.findOne('req-1', {
        userId: 'owner-1',
        role: 'owner',
      });
      expect(res).toHaveProperty('id', 'req-1');
    });
  });

  describe('update', () => {
    it('should throw NotFoundException if request not found', async () => {
      mockMaintenanceRepo.findOne.mockResolvedValue(null);
      await expect(service.update('req-1', {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should update request successfully when status transition is valid', async () => {
      const existing = { id: 'req-1', status: MaintenanceStatus.PENDING };
      mockMaintenanceRepo.findOne.mockResolvedValue(existing);
      mockMaintenanceRepo.save.mockImplementation((entity) =>
        Promise.resolve(entity),
      );

      const res = await service.update('req-1', {
        status: MaintenanceStatus.IN_PROGRESS,
      });
      expect(res.status).toBe(MaintenanceStatus.IN_PROGRESS);
    });

    it('should throw BadRequestException on invalid status transition', async () => {
      const existing = { id: 'req-1', status: MaintenanceStatus.PENDING };
      mockMaintenanceRepo.findOne.mockResolvedValue(existing);

      await expect(
        service.update('req-1', { status: MaintenanceStatus.COMPLETED }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
