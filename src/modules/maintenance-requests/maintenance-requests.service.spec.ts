import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MaintenanceRequestsService } from './maintenance-requests.service';
import {
  MaintenanceRequest,
  MaintenanceStatus,
  MaintenanceIssueType,
} from './entities/maintenance-request.entity';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { SmartBin } from '../bins/entities/bin.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { UserRole } from '../../common/enums/role.enum';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';
import { WebsocketService } from '../websocket/websocket.service';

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

  const mockAlertRepo = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const mockTxQueryBuilder = {
    setLock: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
  };

  const mockManager = {
    create: jest.fn((_entity: any, data: any) => data),
    save: jest.fn((data: any) => Promise.resolve({ id: 'mock-id', ...data })),
    findOne: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockTxQueryBuilder),
  };

  const mockDataSource = {
    transaction: jest.fn(async (cb: any) => cb(mockManager)),
  };

  // ✅ Mock WebsocketService — required constructor dependency
  const mockWebsocketService = {
    emitToOwner: jest.fn(),
    emitToAdmins: jest.fn(),
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockMaintenanceRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);
    mockManager.createQueryBuilder.mockReturnValue(mockTxQueryBuilder);
    mockAlertRepo.find.mockResolvedValue([]);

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
        {
          provide: getRepositoryToken(Alert),
          useValue: mockAlertRepo,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        // ✅ NEW: satisfy the required WebsocketService constructor arg
        {
          provide: WebsocketService,
          useValue: mockWebsocketService,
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
        name: 'Test Bin',
      });

      mockManager.save.mockImplementation((data: any) =>
        Promise.resolve({ id: 'req-1', ...data }),
      );

      const res = await service.create('owner-1', dto);

      expect(res).toHaveProperty('id', 'req-1');
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockManager.create).toHaveBeenCalled();
      expect(mockManager.save).toHaveBeenCalled();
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
        service.findAll({}, { userId: 'u1', role: UserRole.COLLECTOR }),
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
        { userId: 'owner-1', role: UserRole.OWNER },
      );
      expect(res).toEqual([
        { id: 'req-1', resolutionNotes: null, resolvedAt: null },
      ]);
    });

    it('should scope list of requests to Sub-Admin district', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([{ id: 'req-1' }]);

      const res = await service.findAll(
        {},
        { userId: 'sub-1', role: UserRole.SUB_ADMIN, district: 'District 1' },
      );
      expect(res).toHaveProperty('length', 1);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('District 1') },
      );
    });

    it('should fail closed for Sub-Admin without district in findAll', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      const res = await service.findAll(
        {},
        { userId: 'sub-1', role: UserRole.SUB_ADMIN, district: null },
      );
      expect(res).toEqual([]);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('1 = 0');
    });
  });

  describe('findOne', () => {
    it('should throw ForbiddenException if user role is not allowed', async () => {
      await expect(
        service.findOne('req-1', { userId: 'u1', role: UserRole.COLLECTOR }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if request not found', async () => {
      mockQueryBuilder.getOne.mockResolvedValue(null);
      await expect(
        service.findOne('req-1', { userId: 'u1', role: UserRole.SUPER_ADMIN }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if bin is missing', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({ id: 'req-1', bin: null });
      await expect(
        service.findOne('req-1', { userId: 'u1', role: UserRole.SUPER_ADMIN }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if owner does not own the bin', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { ownerId: 'other-owner' },
      });
      await expect(
        service.findOne('req-1', { userId: 'owner-1', role: UserRole.OWNER }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if Sub-Admin accesses foreign district bin', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { district: 'District 2', locationName: 'Central' },
      });
      await expect(
        service.findOne('req-1', {
          userId: 'sub-1',
          role: UserRole.SUB_ADMIN,
          district: 'District 1',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if Sub-Admin accesses bin with substring matching district in findOne', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-substring',
        bin: { district: 'Stueng Mean Chey' },
      });
      await expect(
        service.findOne('req-substring', {
          userId: 'sub-mean-chey',
          role: UserRole.SUB_ADMIN,
          district: 'Mean Chey',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if Sub-Admin has no district in findOne', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { district: 'District 1' },
      });
      await expect(
        service.findOne('req-1', {
          userId: 'sub-1',
          role: UserRole.SUB_ADMIN,
          district: null,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should return request for authorized Sub-Admin in same district', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { district: 'District 1' },
      });
      const res = await service.findOne('req-1', {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'District 1',
      });
      expect(res).toHaveProperty('id', 'req-1');
    });

    it('should return request for authorized owner or super_admin', async () => {
      mockQueryBuilder.getOne.mockResolvedValue({
        id: 'req-1',
        bin: { ownerId: 'owner-1' },
      });
      const res = await service.findOne('req-1', {
        userId: 'owner-1',
        role: UserRole.OWNER,
      });
      expect(res).toHaveProperty('id', 'req-1');
      expect(res).toHaveProperty('resolutionNotes', null);
    });
  });

  describe('update', () => {
    it('should throw NotFoundException if request not found', async () => {
      mockTxQueryBuilder.getOne.mockResolvedValue(null);

      await expect(service.update('req-1', {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if Sub-Admin updates request in foreign district', async () => {
      const existing = {
        id: 'req-1',
        status: MaintenanceStatus.PENDING,
        binId: 'bin-1',
      };
      mockTxQueryBuilder.getOne.mockResolvedValue(existing);
      mockManager.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'District 2',
      });

      await expect(
        service.update(
          'req-1',
          { status: MaintenanceStatus.IN_PROGRESS },
          { userId: 'sub-1', role: UserRole.SUB_ADMIN, district: 'District 1' },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if Sub-Admin has no assigned district in update', async () => {
      const existing = {
        id: 'req-1',
        status: MaintenanceStatus.PENDING,
        binId: 'bin-1',
      };
      mockTxQueryBuilder.getOne.mockResolvedValue(existing);

      await expect(
        service.update(
          'req-1',
          { status: MaintenanceStatus.IN_PROGRESS },
          { userId: 'sub-1', role: UserRole.SUB_ADMIN, district: null },
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should update request successfully when status transition is valid', async () => {
      const existing = {
        id: 'req-1',
        status: MaintenanceStatus.PENDING,
        binId: 'bin-1',
      };

      mockTxQueryBuilder.getOne.mockResolvedValue(existing);
      mockManager.findOne.mockResolvedValue({
        id: 'bin-1',
        name: 'Test Bin',
      });
      mockManager.save.mockImplementation((entity: any) =>
        Promise.resolve(entity),
      );

      const res = await service.update('req-1', {
        status: MaintenanceStatus.IN_PROGRESS,
      });

      expect(res.status).toBe(MaintenanceStatus.IN_PROGRESS);
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockManager.createQueryBuilder).toHaveBeenCalled();
      expect(mockTxQueryBuilder.setLock).toHaveBeenCalledWith(
        'pessimistic_write',
      );
    });

    it('should throw BadRequestException on invalid status transition', async () => {
      const existing = {
        id: 'req-1',
        status: MaintenanceStatus.PENDING,
        binId: 'bin-1',
      };

      mockTxQueryBuilder.getOne.mockResolvedValue(existing);

      await expect(
        service.update('req-1', { status: MaintenanceStatus.COMPLETED }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if bin is deleted', async () => {
      const existing = {
        id: 'req-1',
        status: MaintenanceStatus.PENDING,
        binId: 'bin-1',
      };

      mockTxQueryBuilder.getOne.mockResolvedValue(existing);
      mockManager.findOne.mockResolvedValue(null); // bin deleted
      mockManager.save.mockImplementation((entity: any) =>
        Promise.resolve(entity),
      );

      await expect(
        service.update('req-1', { status: MaintenanceStatus.IN_PROGRESS }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
