import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ActivityLogsService, RequestUser } from './activity-logs.service';
import { ActivityLog } from './entities/activity-log.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  ActivityAction,
  ActivityLogSortBy,
  ActivityResource,
  ActivityStatus,
  SortOrder,
} from './enums/activity-action.enum';
import { ExportFormat } from './dto/export-activity-logs.dto';

describe('ActivityLogsService', () => {
  let service: ActivityLogsService;

  const mockQueryBuilder: any = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
    getMany: jest.fn(),
    getManyAndCount: jest.fn(),
    getCount: jest.fn(),
    getRawMany: jest.fn(),
  };

  const mockActivityLogRepo: any = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
  };

  const superAdminUser: RequestUser = {
    userId: '11111111-1111-1111-1111-111111111111',
    email: 'admin@smartbin.com',
    role: UserRole.SUPER_ADMIN,
  };

  const subAdminUser: RequestUser = {
    userId: '22222222-2222-2222-2222-222222222222',
    email: 'subadmin@smartbin.gov.kh',
    role: UserRole.SUB_ADMIN,
    district: 'Daun Penh',
  };

  const ownerUser: RequestUser = {
    userId: '33333333-3333-3333-3333-333333333333',
    email: 'owner@smartbin.gov.kh',
    role: UserRole.OWNER,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockActivityLogRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ActivityLogsService,
        {
          provide: getRepositoryToken(ActivityLog),
          useValue: mockActivityLogRepo,
        },
      ],
    }).compile();

    service = module.get<ActivityLogsService>(ActivityLogsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('log()', () => {
    it('should create and save an activity log entry', async () => {
      const createDto = {
        userId: superAdminUser.userId,
        userName: 'Super Admin',
        userEmail: superAdminUser.email,
        userRole: UserRole.SUPER_ADMIN,
        action: ActivityAction.CREATE,
        resource: ActivityResource.BINS,
        resourceId: 'bin-uuid-123',
        details: 'Registered a new smart bin',
        metadata: { binName: 'Central Bin' },
        ipAddress: '127.0.0.1',
        userAgent: 'Mozilla/5.0',
        status: ActivityStatus.SUCCESS,
      };

      const savedEntity = {
        id: 'log-uuid-1',
        ...createDto,
        createdAt: new Date(),
      };

      mockActivityLogRepo.create.mockReturnValue(savedEntity);
      mockActivityLogRepo.save.mockResolvedValue(savedEntity);

      const result = await service.log(createDto);

      expect(mockActivityLogRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: createDto.userId,
          action: createDto.action,
          resource: createDto.resource,
          status: ActivityStatus.SUCCESS,
        }),
      );
      expect(mockActivityLogRepo.save).toHaveBeenCalledWith(savedEntity);
      expect(result).toEqual(savedEntity);
    });
  });

  describe('findAll()', () => {
    it('should throw ForbiddenException if user is not an administrator', async () => {
      await expect(service.findAll({}, ownerUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should return paginated activity logs for Super Admin', async () => {
      const mockLogs = [
        {
          id: 'log-1',
          action: ActivityAction.CREATE,
          resource: ActivityResource.BINS,
          createdAt: new Date(),
        },
      ];

      mockQueryBuilder.getManyAndCount.mockResolvedValue([mockLogs, 1]);

      const result = await service.findAll(
        { page: 1, limit: 10, sortBy: ActivityLogSortBy.CREATED_AT },
        superAdminUser,
      );

      expect(result.data).toEqual(mockLogs);
      expect(result.meta).toEqual({
        total: 1,
        page: 1,
        limit: 10,
        totalPages: 1,
      });
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'log.createdAt',
        'DESC',
      );
    });

    it('should apply search and filters in query', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll(
        {
          search: 'Bin-01',
          userId: superAdminUser.userId,
          resource: 'bins',
          action: 'CREATE',
          status: ActivityStatus.SUCCESS,
          district: 'Daun Penh',
          startDate: '2026-09-01T00:00:00Z',
          endDate: '2026-09-30T23:59:59Z',
          sortOrder: SortOrder.ASC,
          sortBy: ActivityLogSortBy.ACTION,
        },
        superAdminUser,
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalled();
      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'log.action',
        'ASC',
      );
    });

    it('should scope Sub-Admin to district jurisdiction', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, subAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('log.district'),
        expect.any(Object),
      );
    });
  });

  describe('findOne()', () => {
    it('should throw NotFoundException if log does not exist', async () => {
      mockActivityLogRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findOne('invalid-id', superAdminUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if user is not admin', async () => {
      mockActivityLogRepo.findOne.mockResolvedValue({ id: 'log-1' });

      await expect(service.findOne('log-1', ownerUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should return log for Super Admin', async () => {
      const mockLog = {
        id: 'log-1',
        action: ActivityAction.UPDATE,
        resource: ActivityResource.GATEWAYS,
        district: 'Chamkar Mon',
      };
      mockActivityLogRepo.findOne.mockResolvedValue(mockLog);

      const result = await service.findOne('log-1', superAdminUser);
      expect(result).toEqual(mockLog);
    });

    it('should throw ForbiddenException for Sub-Admin if log is outside their district', async () => {
      const mockLog = {
        id: 'log-1',
        userId: 'other-user',
        district: 'Chamkar Mon', // subAdminUser has Daun Penh
      };
      mockActivityLogRepo.findOne.mockResolvedValue(mockLog);

      await expect(service.findOne('log-1', subAdminUser)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should allow Sub-Admin if log matches their district', async () => {
      const mockLog = {
        id: 'log-1',
        userId: 'other-user',
        district: 'Daun Penh',
      };
      mockActivityLogRepo.findOne.mockResolvedValue(mockLog);

      const result = await service.findOne('log-1', subAdminUser);
      expect(result).toEqual(mockLog);
    });
  });

  describe('getStats()', () => {
    it('should calculate summary metrics for activity logs', async () => {
      mockQueryBuilder.getCount
        .mockResolvedValueOnce(100) // totalLogs
        .mockResolvedValueOnce(90) // successfulLogs
        .mockResolvedValueOnce(10) // failedLogs
        .mockResolvedValueOnce(25); // logsToday

      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          { resource: 'bins', count: '60' },
          { resource: 'gateways', count: '40' },
        ])
        .mockResolvedValueOnce([
          { action: 'CREATE', count: '50' },
          { action: 'UPDATE', count: '50' },
        ]);

      const stats = await service.getStats(superAdminUser);

      expect(stats.totalLogs).toBe(100);
      expect(stats.successfulLogs).toBe(90);
      expect(stats.failedLogs).toBe(10);
      expect(stats.logsToday).toBe(25);
      expect(stats.byResource).toEqual({ bins: 60, gateways: 40 });
      expect(stats.byAction).toEqual({ CREATE: 50, UPDATE: 50 });
    });
  });

  describe('exportLogs()', () => {
    it('should export logs in CSV format by default', async () => {
      const mockLogs = [
        {
          id: 'log-1',
          createdAt: new Date('2026-09-08T10:00:00Z'),
          userName: 'Admin',
          userEmail: 'admin@smartbin.com',
          userRole: 'super_admin',
          action: 'CREATE',
          resource: 'bins',
          resourceId: 'bin-1',
          district: 'Daun Penh',
          status: 'SUCCESS',
          details: 'Registered bin',
          ipAddress: '127.0.0.1',
          errorMessage: null,
        },
      ];

      mockQueryBuilder.getMany.mockResolvedValue(mockLogs);

      const result = await service.exportLogs(
        { format: ExportFormat.CSV },
        superAdminUser,
      );

      expect(result.format).toBe(ExportFormat.CSV);
      expect(result.contentType).toBe('text/csv');
      expect(result.totalCount).toBe(1);
      expect(result.data).toContain('Log ID');
      expect(result.data).toContain('Registered bin');
    });

    it('should export logs in JSON format when requested', async () => {
      const mockLogs = [{ id: 'log-1', action: 'CREATE' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockLogs);

      const result = await service.exportLogs(
        { format: ExportFormat.JSON },
        superAdminUser,
      );

      expect(result.format).toBe(ExportFormat.JSON);
      expect(result.contentType).toBe('application/json');
      expect(result.data).toEqual(mockLogs);
    });
  });
});
