import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AlertsService, RequestUser } from './alerts.service';
import { Alert, AlertSeverity, AlertType } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  AlertCategoryFilter,
  AlertSortBy,
  AlertStatusFilter,
  SortOrder,
} from './dto/query-alerts.dto';
import { ExportFormat } from './dto/export-alerts.dto';

describe('AlertsService', () => {
  let service: AlertsService;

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
    getMany: jest.fn(),
    getManyAndCount: jest.fn(),
    getCount: jest.fn(),
    getRawMany: jest.fn(),
  };

  const mockAlertRepo: any = {
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
  };

  const mockBinRepo: any = {
    findOne: jest.fn(),
  };

  const mockSuperAdminUser: RequestUser = {
    userId: 'admin-uuid',
    email: 'admin@smartbin.gov.kh',
    role: UserRole.SUPER_ADMIN,
  };

  const mockOwnerUser: RequestUser = {
    userId: 'owner-uuid',
    email: 'owner@smartbin.gov.kh',
    role: UserRole.OWNER,
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAlertRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AlertsService,
        {
          provide: getRepositoryToken(Alert),
          useValue: mockAlertRepo,
        },
        {
          provide: getRepositoryToken(SmartBin),
          useValue: mockBinRepo,
        },
      ],
    }).compile();

    service = module.get<AlertsService>(AlertsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('should return paginated alerts with metadata for Super Admin', async () => {
      const mockAlerts = [
        {
          id: 'alert-1',
          binId: 'bin-1',
          type: AlertType.BIN_FULL,
          severity: AlertSeverity.HIGH,
          isResolved: false,
          triggeredAt: new Date(),
        },
      ];

      mockQueryBuilder.getManyAndCount.mockResolvedValue([mockAlerts, 1]);

      const result = await service.findAll(
        {
          page: 1,
          limit: 10,
          status: AlertStatusFilter.UNRESOLVED,
          sortBy: AlertSortBy.TRIGGERED_AT,
          sortOrder: SortOrder.DESC,
        },
        mockSuperAdminUser,
      );

      expect(result.data).toEqual(mockAlerts);
      expect(result.meta.total).toBe(1);
      expect(result.meta.page).toBe(1);
      expect(result.meta.totalPages).toBe(1);
    });

    it('should apply category and search filters', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll(
        {
          category: AlertCategoryFilter.CAPACITY,
          search: 'Central',
          startDate: '2026-08-01T00:00:00Z',
          endDate: '2026-08-20T00:00:00Z',
          severity: AlertSeverity.HIGH,
          type: AlertType.BIN_FULL,
        },
        mockOwnerUser,
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        { ownerId: mockOwnerUser.userId },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.type IN (:...capacityTypes)',
        { capacityTypes: ['bin_warning', 'bin_full'] },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('LOWER(bin.name) LIKE :search'),
        { search: '%central%' },
      );
    });
  });

  describe('findAllForUser', () => {
    it('should return complete unpaginated alerts for user', async () => {
      const mockAlerts = [{ id: 'alert-1' }, { id: 'alert-2' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);

      const result = await service.findAllForUser(mockSuperAdminUser);
      expect(result).toEqual(mockAlerts);
      expect(mockQueryBuilder.getMany).toHaveBeenCalled();
    });
  });

  describe('findUnresolvedForUser', () => {
    it('should return complete unpaginated unresolved alerts for user', async () => {
      const mockAlerts = [{ id: 'alert-1', isResolved: false }];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);

      const result = await service.findUnresolvedForUser(mockOwnerUser);
      expect(result).toEqual(mockAlerts);
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.isResolved = false',
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        { ownerId: mockOwnerUser.userId },
      );
    });
  });

  describe('getStats', () => {
    it('should calculate severity and category summaries', async () => {
      mockQueryBuilder.getCount
        .mockResolvedValueOnce(10) // totalAlerts
        .mockResolvedValueOnce(4); // unresolvedAlerts

      mockQueryBuilder.getRawMany
        .mockResolvedValueOnce([
          { severity: 'critical', count: '1' },
          { severity: 'high', count: '3' },
        ])
        .mockResolvedValueOnce([
          { type: 'bin_full', count: '2' },
          { type: 'bin_warning', count: '1' },
          { type: 'bin_offline', count: '1' },
        ]);

      const stats = await service.getStats(mockSuperAdminUser);

      expect(stats.totalAlerts).toBe(10);
      expect(stats.unresolvedAlerts).toBe(4);
      expect(stats.resolvedAlerts).toBe(6);
      expect(stats.bySeverity.critical).toBe(1);
      expect(stats.bySeverity.high).toBe(3);
      expect(stats.byCategory.capacity).toBe(3);
      expect(stats.byCategory.connectivity).toBe(1);
    });
  });

  describe('create', () => {
    it('should create an alert successfully when user owns the bin', async () => {
      const mockBin = {
        id: 'bin-1',
        name: 'Bin 1',
        ownerId: 'owner-uuid',
      };
      mockBinRepo.findOne.mockResolvedValue(mockBin);

      const createdAlert = {
        id: 'alert-1',
        binId: 'bin-1',
        type: AlertType.DAMAGE_REPORTED,
        severity: AlertSeverity.CRITICAL,
        message: 'Lid broken',
      };
      mockAlertRepo.create.mockReturnValue(createdAlert);
      mockAlertRepo.save.mockResolvedValue(createdAlert);

      const result = await service.create(
        {
          binId: 'bin-1',
          type: AlertType.DAMAGE_REPORTED,
          message: 'Lid broken',
        },
        mockOwnerUser,
      );

      expect(result).toBeDefined();
      expect(result.severity).toBe(AlertSeverity.CRITICAL);
    });

    it('should throw NotFoundException if bin does not exist', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(
        service.create(
          {
            binId: 'non-existent',
            type: AlertType.DAMAGE_REPORTED,
            message: 'Lid broken',
          },
          mockOwnerUser,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if owner does not own the bin', async () => {
      const mockBin = {
        id: 'bin-1',
        ownerId: 'different-owner-id',
      };
      mockBinRepo.findOne.mockResolvedValue(mockBin);

      await expect(
        service.create(
          {
            binId: 'bin-1',
            type: AlertType.DAMAGE_REPORTED,
            message: 'Lid broken',
          },
          mockOwnerUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('resolve', () => {
    it('should mark an alert resolved via targeted update without overwriting full entity', async () => {
      const mockAlert = {
        id: 'alert-1',
        bin: { ownerId: 'owner-uuid' },
        isResolved: false,
        isAcknowledged: true,
      };
      const resolvedAlert = {
        ...mockAlert,
        isResolved: true,
        resolvedAt: new Date(),
        resolvedBy: mockOwnerUser.userId,
        resolutionNotes: 'Fixed by team',
      };
      mockAlertRepo.findOne
        .mockResolvedValueOnce(mockAlert)
        .mockResolvedValueOnce(resolvedAlert);
      mockAlertRepo.update.mockResolvedValue({ affected: 1 });

      const result = await service.resolve('alert-1', mockOwnerUser, {
        resolutionNotes: 'Fixed by team',
      });

      expect(result.isResolved).toBe(true);
      expect(result.isAcknowledged).toBe(true);
      expect(result.resolvedBy).toBe(mockOwnerUser.userId);
      expect(result.resolutionNotes).toBe('Fixed by team');
      expect(mockAlertRepo.update).toHaveBeenCalledWith(
        { id: 'alert-1' },
        expect.objectContaining({
          isResolved: true,
          resolvedAt: expect.any(Date),
          resolvedBy: mockOwnerUser.userId,
          resolutionNotes: 'Fixed by team',
        }),
      );
      expect(mockAlertRepo.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException if alert does not exist or user does not own it', async () => {
      mockAlertRepo.findOne.mockResolvedValue(null);

      await expect(service.resolve('alert-1', mockOwnerUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('acknowledge', () => {
    it('should acknowledge an alert when user has access and persist acknowledgment via targeted update', async () => {
      const mockAlert = {
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        bin: { ownerId: 'owner-uuid' },
        isResolved: true,
        isAcknowledged: false,
      };
      const acknowledgedAlert = {
        ...mockAlert,
        isAcknowledged: true,
        acknowledgedAt: new Date(),
        acknowledgedBy: mockOwnerUser.userId,
        acknowledgementNote: 'Noted',
      };
      mockAlertRepo.findOne.mockResolvedValueOnce(mockAlert);
      mockAlertRepo.findOneOrFail.mockResolvedValueOnce(acknowledgedAlert);
      mockAlertRepo.update.mockResolvedValue({ affected: 1 });

      const result = await service.acknowledge('alert-1', mockOwnerUser, {
        note: 'Noted',
      });

      expect(result.isAcknowledged).toBe(true);
      expect(result.isResolved).toBe(true);
      expect(result.acknowledgedBy).toBe(mockOwnerUser.userId);
      expect(result.acknowledgementNote).toBe('Noted');
      expect(result.acknowledgedAt).toBeInstanceOf(Date);
      expect(mockAlertRepo.update).toHaveBeenCalledWith(
        { id: 'alert-1', isAcknowledged: false },
        expect.objectContaining({
          isAcknowledged: true,
          acknowledgedAt: expect.any(Date),
          acknowledgedBy: 'owner-uuid',
          acknowledgementNote: 'Noted',
        }),
      );
      expect(mockAlertRepo.save).not.toHaveBeenCalled();
    });

    it('should throw BadRequestException if alert is already acknowledged', async () => {
      const mockAlert = {
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        bin: { ownerId: 'owner-uuid' },
        isResolved: true,
        isAcknowledged: true,
      };
      mockAlertRepo.findOne.mockResolvedValueOnce(mockAlert);
      mockAlertRepo.update.mockResolvedValue({ affected: 0 });

      await expect(
        service.acknowledge('alert-1', mockOwnerUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException if alert not found', async () => {
      mockAlertRepo.findOne.mockResolvedValue(null);

      await expect(
        service.acknowledge('non-existent', mockSuperAdminUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if Super Admin attempts to acknowledge MAINTENANCE_UPDATED alert', async () => {
      const mockAlert = {
        id: 'alert-maint-updated',
        type: AlertType.MAINTENANCE_UPDATED,
        bin: { ownerId: 'owner-uuid' },
      };
      mockAlertRepo.findOne.mockResolvedValue(mockAlert);

      await expect(
        service.acknowledge('alert-maint-updated', mockSuperAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if Owner attempts to acknowledge MAINTENANCE_REQUESTED alert', async () => {
      const mockAlert = {
        id: 'alert-maint-req',
        type: AlertType.MAINTENANCE_REQUESTED,
        bin: { ownerId: 'owner-uuid' },
      };
      mockAlertRepo.findOne.mockResolvedValue(mockAlert);

      await expect(
        service.acknowledge('alert-maint-req', mockOwnerUser),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('batchAcknowledge', () => {
    it('should batch acknowledge alerts and persist updates', async () => {
      const mockAlerts = [{ id: 'alert-1' }, { id: 'alert-2' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);
      mockAlertRepo.update.mockResolvedValue({ affected: 2 });

      const res = await service.batchAcknowledge(
        { ids: ['alert-1', 'alert-2'] },
        mockSuperAdminUser,
      );

      expect(res.count).toBe(2);
      expect(res.message).toBe('Successfully acknowledged 2 alert(s).');
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.isAcknowledged = false',
      );
      expect(mockAlertRepo.update).toHaveBeenCalledWith(
        { id: expect.anything(), isAcknowledged: false },
        expect.objectContaining({
          isAcknowledged: true,
          acknowledgedAt: expect.any(Date),
          acknowledgedBy: mockSuperAdminUser.userId,
        }),
      );
    });

    it('should return count 0 when no alerts found', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      const res = await service.batchAcknowledge(
        { ids: ['alert-unknown'] },
        mockOwnerUser,
      );

      expect(res.count).toBe(0);
      expect(res.message).toBe('Successfully acknowledged 0 alert(s).');
      expect(mockAlertRepo.update).not.toHaveBeenCalled();
    });

    it('should accurately return affected count when concurrent requests acknowledge items', async () => {
      const mockAlerts = [{ id: 'alert-1' }, { id: 'alert-2' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);
      mockAlertRepo.update.mockResolvedValue({ affected: 1 });

      const res = await service.batchAcknowledge(
        { ids: ['alert-1', 'alert-2'] },
        mockSuperAdminUser,
      );

      expect(res.count).toBe(1);
      expect(res.message).toBe('Successfully acknowledged 1 alert(s).');
    });
  });

  describe('bulkResolve', () => {
    it('should throw BadRequestException if no alertIds or binId provided', async () => {
      await expect(service.bulkResolve({}, mockOwnerUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should bulk resolve alerts atomically checking isResolved: false', async () => {
      const mockActiveAlerts = [{ id: 'alert-1' }, { id: 'alert-2' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockActiveAlerts);
      mockAlertRepo.update.mockResolvedValue({ affected: 2 });

      const res = await service.bulkResolve(
        {
          alertIds: ['alert-1', 'alert-2'],
          resolutionNotes: 'Bulk cleared',
        },
        mockSuperAdminUser,
      );

      expect(res.resolvedCount).toBe(2);
      expect(mockAlertRepo.update).toHaveBeenCalledWith(
        {
          id: expect.anything(),
          isResolved: false,
        },
        expect.objectContaining({
          isResolved: true,
          resolutionNotes: 'Bulk cleared',
        }),
      );
    });

    it('should accurately return affected count when concurrent requests resolve items', async () => {
      const mockActiveAlerts = [{ id: 'alert-1' }, { id: 'alert-2' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockActiveAlerts);
      // Another request resolved alert-1 concurrently, so only 1 row was updated
      mockAlertRepo.update.mockResolvedValue({ affected: 1 });

      const res = await service.bulkResolve(
        {
          alertIds: ['alert-1', 'alert-2'],
        },
        mockSuperAdminUser,
      );

      expect(res.resolvedCount).toBe(1);
      expect(res.message).toBe('Successfully resolved 1 alert(s).');
    });
  });

  describe('exportAlerts', () => {
    it('should export alerts as CSV', async () => {
      const mockAlerts = [
        {
          id: 'alert-1',
          binId: 'bin-1',
          bin: { name: 'Market Bin', locationName: 'Phnom Penh' },
          type: AlertType.BIN_FULL,
          severity: AlertSeverity.HIGH,
          message: 'Bin full at 95%',
          isResolved: false,
          triggeredAt: new Date('2026-08-20T10:00:00Z'),
          resolvedAt: null,
          resolvedBy: null,
          resolutionNotes: null,
        },
      ];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);

      const result = await service.exportAlerts(
        { format: ExportFormat.CSV },
        mockSuperAdminUser,
      );

      expect(result.format).toBe(ExportFormat.CSV);
      expect(result.contentType).toBe('text/csv');
      expect(result.totalCount).toBe(1);
      expect(result.data).toContain('Alert ID');
      expect(result.data).toContain('"Market Bin"');
    });

    it('should export alerts as JSON', async () => {
      const mockAlerts = [{ id: 'alert-1' }];
      mockQueryBuilder.getMany.mockResolvedValue(mockAlerts);

      const result = await service.exportAlerts(
        { format: ExportFormat.JSON },
        mockSuperAdminUser,
      );

      expect(result.format).toBe(ExportFormat.JSON);
      expect(result.contentType).toBe('application/json');
      expect(result.totalCount).toBe(1);
      expect(result.data).toEqual(mockAlerts);
    });

    it('should apply limit and offset when provided in ExportAlertsDto', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      await service.exportAlerts(
        { limit: 100, offset: 50 },
        mockSuperAdminUser,
      );

      expect(mockQueryBuilder.take).toHaveBeenCalledWith(100);
      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(50);
    });
  });
});
