import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AlertsService, RequestUser } from './alerts.service';
import { Alert, AlertSeverity, AlertType } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import {
  MaintenanceRequest,
  MaintenanceStatus,
} from '../maintenance-requests/entities/maintenance-request.entity';
import { UserRole } from '../users/entities/user.entity';
import {
  AlertCategoryFilter,
  AlertSortBy,
  AlertStatusFilter,
  SortOrder,
} from './dto/query-alerts.dto';
import { ExportFormat } from './dto/export-alerts.dto';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';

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
    setLock: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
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

  const mockMaintenanceRepo: any = {
    findOne: jest.fn(),
    createQueryBuilder: jest.fn(),
  };

  const mockGatewayRepo: any = {
    findOne: jest.fn(),
    find: jest.fn(),
    save: jest.fn(),
  };

  const mockWebsocketService: any = {
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
    emitToOwner: jest.fn(),
  };

  const mockSettingsService: any = {
    getCategory: jest.fn().mockResolvedValue({
      values: {
        gatewayOfflineAlert: true,
        gatewayOnlineAlert: true,
        notifySuperAdminGatewayAlerts: true,
        notifySubAdminGatewayAlerts: true,
      },
    }),
  };

  const mockManager: any = {
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    create: jest.fn((_entity: unknown, data: unknown) => data),
    save: jest.fn(async (entity: unknown) => entity),
  };

  const mockDataSource: any = {
    transaction: jest.fn(
      async (cb: (m: typeof mockManager) => Promise<unknown>) =>
        cb(mockManager),
    ),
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

  const mockSubAdminUser: RequestUser = {
    userId: 'subadmin-uuid',
    email: 'subadmin@smartbin.gov.kh',
    role: UserRole.SUB_ADMIN,
    district: 'Daun Penh',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockAlertRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);
    mockManager.createQueryBuilder.mockReturnValue(mockQueryBuilder);
    mockSettingsService.getCategory.mockResolvedValue({
      values: {
        gatewayOfflineAlert: true,
        gatewayOnlineAlert: true,
        notifySuperAdminGatewayAlerts: true,
        notifySubAdminGatewayAlerts: true,
      },
    });
    mockDataSource.transaction.mockImplementation(
      async (cb: (m: typeof mockManager) => Promise<unknown>) =>
        cb(mockManager),
    );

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
        {
          provide: getRepositoryToken(MaintenanceRequest),
          useValue: mockMaintenanceRepo,
        },
        {
          provide: getRepositoryToken(Gateway),
          useValue: mockGatewayRepo,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
        {
          provide: WebsocketService,
          useValue: mockWebsocketService,
        },
        {
          provide: SystemSettingsService,
          useValue: mockSettingsService,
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
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.type != :adminOnlyType',
        { adminOnlyType: AlertType.MAINTENANCE_REQUESTED },
      );
    });

    it('should exclude MAINTENANCE_UPDATED alerts for admin and sub-admin queries', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, mockSuperAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.type != :ownerOnlyType',
        { ownerOnlyType: AlertType.MAINTENANCE_UPDATED },
      );
    });

    it('should filter out gateway alerts when excludeGateways is true', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ excludeGateways: true }, mockSuperAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.gatewayId IS NULL',
      );
    });

    it('should not exclude gateway alerts when excludeGateways is false or not provided', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ excludeGateways: false }, mockSuperAdminUser);

      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        'alert.gatewayId IS NULL',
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
        .mockResolvedValueOnce(10)
        .mockResolvedValueOnce(4);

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
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'different-owner-id',
      });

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
    it('should mark a normal alert resolved inside a transaction', async () => {
      const mockAlert = {
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        binId: 'bin-1',
        isResolved: false,
        isAcknowledged: true,
      };

      mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockAlert });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });
      mockManager.findOneOrFail.mockResolvedValueOnce({
        ...mockAlert,
        isResolved: true,
        resolvedBy: mockOwnerUser.userId,
        resolutionNotes: 'Fixed by team',
        bin: { ownerId: 'owner-uuid' },
      });

      const result = await service.resolve('alert-1', mockOwnerUser, {
        resolutionNotes: 'Fixed by team',
      });

      expect(result.isResolved).toBe(true);
      expect(result.resolvedBy).toBe(mockOwnerUser.userId);
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryBuilder.setLock).toHaveBeenCalledWith(
        'pessimistic_write',
      );
      expect(mockManager.save).toHaveBeenCalled();
    });

    it('should throw BadRequestException if alert is already resolved', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        binId: 'bin-1',
        isResolved: true,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });

      await expect(service.resolve('alert-1', mockOwnerUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException if alert does not exist', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce(null);

      await expect(service.resolve('alert-1', mockOwnerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ForbiddenException if admin resolves MAINTENANCE_UPDATED', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-1',
        type: AlertType.MAINTENANCE_UPDATED,
        binId: 'bin-1',
        isResolved: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });

      await expect(
        service.resolve('alert-1', mockSuperAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should complete linked maintenance request when already in_progress', async () => {
      const mockAlert = {
        id: 'alert-maint',
        type: AlertType.MAINTENANCE_REQUESTED,
        binId: 'bin-1',
        maintenanceRequestId: 'req-1',
        isResolved: false,
      };
      const mockRequest = {
        id: 'req-1',
        binId: 'bin-1',
        status: MaintenanceStatus.IN_PROGRESS,
      };

      // 1) locked alert  2) locked maintenance request
      mockQueryBuilder.getOne
        .mockResolvedValueOnce({ ...mockAlert })
        .mockResolvedValueOnce({ ...mockRequest });

      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
        name: 'Bin 1',
      });
      mockManager.findOneOrFail.mockResolvedValueOnce({
        ...mockAlert,
        isResolved: true,
      });

      await service.resolve('alert-maint', mockSuperAdminUser, {
        resolutionNotes: 'Done',
      });

      expect(mockManager.save).toHaveBeenCalled();
      expect(mockManager.create).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          type: AlertType.MAINTENANCE_UPDATED,
          message: expect.stringContaining('Completed'),
        }),
      );
    });

    it('should reject resolve when maintenance request is still pending', async () => {
      const mockAlert = {
        id: 'alert-maint',
        type: AlertType.MAINTENANCE_REQUESTED,
        binId: 'bin-1',
        maintenanceRequestId: 'req-1',
        isResolved: false,
      };
      const mockRequest = {
        id: 'req-1',
        binId: 'bin-1',
        status: MaintenanceStatus.PENDING,
      };

      mockQueryBuilder.getOne
        .mockResolvedValueOnce({ ...mockAlert })
        .mockResolvedValueOnce({ ...mockRequest });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
        name: 'Bin 1',
      });

      await expect(
        service.resolve('alert-maint', mockSuperAdminUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject resolve when maintenanceRequestId is null and no unique open request', async () => {
      const mockAlert = {
        id: 'alert-legacy',
        type: AlertType.MAINTENANCE_REQUESTED,
        binId: 'bin-1',
        maintenanceRequestId: null,
        isResolved: false,
      };

      mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockAlert });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });
      // ensureMaintenanceLink → getMany returns 0 or 2+
      mockQueryBuilder.getMany.mockResolvedValueOnce([]);

      await expect(
        service.resolve('alert-legacy', mockSuperAdminUser),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('acknowledge', () => {
    it('should acknowledge a normal alert (transaction + lock)', async () => {
      const mockAlert = {
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        binId: 'bin-1',
        isAcknowledged: false,
      };

      mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockAlert });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });
      mockManager.findOneOrFail.mockResolvedValueOnce({
        ...mockAlert,
        isAcknowledged: true,
        acknowledgedBy: mockOwnerUser.userId,
        acknowledgementNote: 'Noted',
      });

      const result = await service.acknowledge('alert-1', mockOwnerUser, {
        note: 'Noted',
      });

      expect(result.isAcknowledged).toBe(true);
      expect(result.acknowledgedBy).toBe(mockOwnerUser.userId);
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockQueryBuilder.setLock).toHaveBeenCalledWith(
        'pessimistic_write',
      );
      expect(mockManager.save).toHaveBeenCalled();
    });

    it('should throw BadRequestException if already acknowledged', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-1',
        type: AlertType.BIN_FULL,
        binId: 'bin-1',
        isAcknowledged: true,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });

      await expect(
        service.acknowledge('alert-1', mockOwnerUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw NotFoundException if alert not found', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce(null);

      await expect(
        service.acknowledge('non-existent', mockSuperAdminUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ForbiddenException if Super Admin acknowledges MAINTENANCE_UPDATED', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-maint-updated',
        type: AlertType.MAINTENANCE_UPDATED,
        binId: 'bin-1',
        isAcknowledged: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });

      await expect(
        service.acknowledge('alert-maint-updated', mockSuperAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if Owner acknowledges MAINTENANCE_REQUESTED', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-maint-req',
        type: AlertType.MAINTENANCE_REQUESTED,
        binId: 'bin-1',
        isAcknowledged: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
      });

      await expect(
        service.acknowledge('alert-maint-req', mockOwnerUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should move linked pending request to in_progress and create owner alert', async () => {
      const mockAlert = {
        id: 'alert-maint',
        type: AlertType.MAINTENANCE_REQUESTED,
        binId: 'bin-1',
        maintenanceRequestId: 'req-1',
        isAcknowledged: false,
      };
      const mockRequest = {
        id: 'req-1',
        binId: 'bin-1',
        status: MaintenanceStatus.PENDING,
      };

      mockQueryBuilder.getOne
        .mockResolvedValueOnce({ ...mockAlert })
        .mockResolvedValueOnce({ ...mockRequest });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-uuid',
        name: 'Bin 1',
      });
      mockManager.findOneOrFail.mockResolvedValueOnce({
        ...mockAlert,
        isAcknowledged: true,
      });

      await service.acknowledge('alert-maint', mockSuperAdminUser, {
        note: 'Starting',
      });

      expect(mockManager.save).toHaveBeenCalled();
      expect(mockManager.create).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          type: AlertType.MAINTENANCE_UPDATED,
          message: expect.stringContaining('In Progress'),
        }),
      );
    });
  });

  describe('batchAcknowledge', () => {
    it('should batch acknowledge non-maintenance alerts', async () => {
      mockAlertRepo.find.mockResolvedValue([
        { id: 'alert-1', type: AlertType.BIN_FULL },
        { id: 'alert-2', type: AlertType.BIN_WARNING },
      ]);
      mockQueryBuilder.getMany.mockResolvedValue([
        { id: 'alert-1' },
        { id: 'alert-2' },
      ]);
      mockAlertRepo.update.mockResolvedValue({ affected: 2 });

      const res = await service.batchAcknowledge(
        { ids: ['alert-1', 'alert-2'] },
        mockSuperAdminUser,
      );

      expect(res.count).toBe(2);
      expect(res.message).toBe('Successfully acknowledged 2 alert(s).');
    });

    it('should reject batch when admin includes maintenance_requested ids', async () => {
      mockAlertRepo.find.mockResolvedValue([
        { id: 'alert-1', type: AlertType.MAINTENANCE_REQUESTED },
      ]);

      await expect(
        service.batchAcknowledge({ ids: ['alert-1'] }, mockSuperAdminUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('should return count 0 when no alerts found', async () => {
      mockAlertRepo.find.mockResolvedValue([
        { id: 'alert-unknown', type: AlertType.BIN_FULL },
      ]);
      mockQueryBuilder.getMany.mockResolvedValue([]);

      const res = await service.batchAcknowledge(
        { ids: ['alert-unknown'] },
        mockOwnerUser,
      );

      expect(res.count).toBe(0);
      expect(mockAlertRepo.update).not.toHaveBeenCalled();
    });
  });

  describe('bulkResolve', () => {
    it('should throw BadRequestException if no alertIds or binId provided', async () => {
      await expect(service.bulkResolve({}, mockOwnerUser)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should bulk resolve non-maintenance alerts', async () => {
      mockAlertRepo.find.mockResolvedValue([
        { id: 'alert-1', type: AlertType.BIN_FULL },
      ]);
      mockQueryBuilder.getMany.mockResolvedValue([
        { id: 'alert-1' },
        { id: 'alert-2' },
      ]);
      mockAlertRepo.update.mockResolvedValue({ affected: 2 });

      const res = await service.bulkResolve(
        {
          alertIds: ['alert-1', 'alert-2'],
          resolutionNotes: 'Bulk cleared',
        },
        mockSuperAdminUser,
      );

      expect(res.resolvedCount).toBe(2);
    });

    it('should reject bulk when admin includes maintenance_requested ids', async () => {
      mockAlertRepo.find.mockResolvedValue([
        { id: 'alert-maint', type: AlertType.MAINTENANCE_REQUESTED },
      ]);

      await expect(
        service.bulkResolve({ alertIds: ['alert-maint'] }, mockSuperAdminUser),
      ).rejects.toThrow(BadRequestException);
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
      expect(result.totalCount).toBe(1);
      expect(result.data).toEqual(mockAlerts);
    });

    it('should apply limit and offset when provided', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      await service.exportAlerts(
        { limit: 100, offset: 50 },
        mockSuperAdminUser,
      );

      expect(mockQueryBuilder.take).toHaveBeenCalledWith(100);
      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(50);
    });

    it('should filter out gateway alerts when excludeGateways is true in export', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      await service.exportAlerts(
        { format: ExportFormat.CSV, excludeGateways: true },
        mockSuperAdminUser,
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'alert.gatewayId IS NULL',
      );
    });

    it('should not exclude gateway alerts when excludeGateways is false or not provided in export', async () => {
      mockQueryBuilder.getMany.mockResolvedValue([]);

      await service.exportAlerts(
        { format: ExportFormat.CSV, excludeGateways: false },
        mockSuperAdminUser,
      );

      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        'alert.gatewayId IS NULL',
      );
    });
  });

  describe('Sub-Administrator District Jurisdiction', () => {
    it('should filter alerts by district for SUB_ADMIN user in findAll', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, mockSubAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(COALESCE(bin.district, gateway.district))) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should throw ForbiddenException if SUB_ADMIN resolves an alert for bin with substring matching district', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-substring',
        type: AlertType.BIN_FULL,
        binId: 'bin-stueng-mean-chey',
        isResolved: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-stueng-mean-chey',
        district: 'Stueng Mean Chey',
        locationName: 'Stueng Mean Chey Market',
      });

      const meanCheySubAdmin = {
        userId: 'sub-mean-chey',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Mean Chey',
      };

      await expect(
        service.resolve('alert-substring', meanCheySubAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if SUB_ADMIN resolves an alert for bin outside district', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-outside',
        type: AlertType.BIN_FULL,
        binId: 'bin-sen-sok',
        isResolved: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-sen-sok',
        district: 'Sen Sok',
        locationName: 'Building A, Sen Sok',
      });

      await expect(
        service.resolve('alert-outside', mockSubAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow SUB_ADMIN to resolve an alert for bin inside district', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-inside',
        type: AlertType.BIN_FULL,
        binId: 'bin-daun-penh',
        isResolved: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-daun-penh',
        district: 'Daun Penh',
        locationName: 'Central Market, Daun Penh',
      });
      mockManager.findOneOrFail.mockResolvedValueOnce({
        id: 'alert-inside',
        isResolved: true,
      });

      const result = await service.resolve('alert-inside', mockSubAdminUser);
      expect(result.isResolved).toBe(true);
    });

    it('should throw ForbiddenException if SUB_ADMIN acknowledges an alert for bin outside district', async () => {
      mockQueryBuilder.getOne.mockResolvedValueOnce({
        id: 'alert-outside-ack',
        type: AlertType.BIN_FULL,
        binId: 'bin-sen-sok',
        isAcknowledged: false,
      });
      mockManager.findOne.mockResolvedValueOnce({
        id: 'bin-sen-sok',
        district: 'Sen Sok',
        locationName: 'Building A, Sen Sok',
      });

      await expect(
        service.acknowledge('alert-outside-ack', mockSubAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if SUB_ADMIN creates an alert for bin outside district', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-sen-sok',
        district: 'Sen Sok',
        locationName: 'Building A, Sen Sok',
      });

      await expect(
        service.create(
          {
            binId: 'bin-sen-sok',
            type: AlertType.DAMAGE_REPORTED,
            message: 'Broken lid',
          },
          mockSubAdminUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Gateway Alerts & handleGatewayStatusChange', () => {
    const mockGw: Gateway = {
      id: 'gw-1',
      eui: 'AA555A0000000001',
      name: 'North Tower GW',
      district: 'Daun Penh',
      locationName: 'Central Market Tower',
      latitude: 11.5696,
      longitude: 104.921,
      isOnline: true,
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      bins: [],
      alerts: [],
    };

    describe('handleGatewayStatusChange', () => {
      it('should create GATEWAY_OFFLINE alert and emit websocket events when gateway goes offline', async () => {
        mockAlertRepo.findOne.mockResolvedValueOnce(null);
        const createdAlert = {
          id: 'alert-gw-offline',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_OFFLINE,
          severity: AlertSeverity.HIGH,
          message: `Gateway "${mockGw.name}" (${mockGw.eui}) is offline in Daun Penh.`,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: new Date(),
        };
        mockAlertRepo.create.mockReturnValue(createdAlert);
        mockAlertRepo.save.mockResolvedValue({
          ...createdAlert,
          gateway: mockGw,
        });

        const result = await service.handleGatewayStatusChange(mockGw, false);

        expect(result).toBeDefined();
        expect(result?.type).toBe(AlertType.GATEWAY_OFFLINE);
        expect(result?.severity).toBe(AlertSeverity.HIGH);
        expect(mockAlertRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({
            gatewayId: mockGw.id,
            binId: null,
            type: AlertType.GATEWAY_OFFLINE,
            severity: AlertSeverity.HIGH,
            isResolved: false,
          }),
        );
        expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
          'alert:created',
          expect.objectContaining({
            gatewayId: mockGw.id,
            type: AlertType.GATEWAY_OFFLINE,
            district: 'Daun Penh',
          }),
        );
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:created',
          expect.objectContaining({
            gatewayId: mockGw.id,
            type: AlertType.GATEWAY_OFFLINE,
          }),
        );
      });

      it('should return existing alert and not create duplicate if unresolved GATEWAY_OFFLINE alert already exists', async () => {
        const existingOfflineAlert = {
          id: 'alert-gw-existing',
          gatewayId: mockGw.id,
          type: AlertType.GATEWAY_OFFLINE,
          isResolved: false,
        };
        mockAlertRepo.findOne.mockResolvedValueOnce(existingOfflineAlert);

        const result = await service.handleGatewayStatusChange(mockGw, false);

        expect(result).toBe(existingOfflineAlert);
        expect(mockAlertRepo.create).not.toHaveBeenCalled();
        expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
      });

      it('should catch 23505 unique constraint violation on concurrent insert and return existing alert without duplicate notifications', async () => {
        // Initial findOne returns null (simulating concurrent scan where neither has inserted yet)
        mockAlertRepo.findOne.mockResolvedValueOnce(null);

        const createdAlert = {
          id: 'alert-gw-offline',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_OFFLINE,
          severity: AlertSeverity.HIGH,
          message: `Gateway "${mockGw.name}" (${mockGw.eui}) is offline in Daun Penh.`,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: new Date(),
        };
        mockAlertRepo.create.mockReturnValue(createdAlert);

        // Concurrent insert throws PostgreSQL 23505 unique violation
        const dbError: any = new Error(
          'duplicate key value violates unique constraint',
        );
        dbError.code = '23505';
        mockAlertRepo.save.mockRejectedValueOnce(dbError);

        // findOne on fallback returns the alert that the concurrent thread just inserted
        const concurrentAlert = {
          ...createdAlert,
          id: 'alert-gw-concurrent',
        };
        mockAlertRepo.findOne.mockResolvedValueOnce(concurrentAlert);

        const result = await service.handleGatewayStatusChange(mockGw, false);

        expect(result).toBe(concurrentAlert);
        expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
        expect(mockWebsocketService.emitToDistrict).not.toHaveBeenCalled();
      });

      it('should not create GATEWAY_OFFLINE alert if gatewayOfflineAlert setting is disabled', async () => {
        mockSettingsService.getCategory.mockResolvedValueOnce({
          values: {
            gatewayOfflineAlert: false,
            gatewayOnlineAlert: true,
            notifySuperAdminGatewayAlerts: true,
            notifySubAdminGatewayAlerts: true,
          },
        });

        const result = await service.handleGatewayStatusChange(mockGw, false);

        expect(result).toBeNull();
        expect(mockAlertRepo.create).not.toHaveBeenCalled();
      });

      it('should auto-resolve open GATEWAY_OFFLINE alerts and create immediately-resolved GATEWAY_ONLINE alert when gateway comes back online', async () => {
        const openOfflineAlert: any = {
          id: 'alert-gw-open',
          gatewayId: mockGw.id,
          type: AlertType.GATEWAY_OFFLINE,
          severity: AlertSeverity.HIGH,
          message: 'Gateway offline',
          isResolved: false,
          isAcknowledged: false,
          resolutionNotes: null,
        };
        // find() for open GATEWAY_OFFLINE alerts
        mockAlertRepo.find.mockResolvedValueOnce([openOfflineAlert]);
        // find() for prior unresolved GATEWAY_ONLINE alerts (none)
        mockAlertRepo.find.mockResolvedValueOnce([]);

        const createdOnlineAlert = {
          id: 'alert-gw-online',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_ONLINE,
          severity: AlertSeverity.LOW,
          message: `Gateway "${mockGw.name}" (${mockGw.eui}) is back online in Daun Penh.`,
          isResolved: true,
          isAcknowledged: false,
          triggeredAt: new Date(),
          resolvedAt: new Date(),
          resolutionNotes:
            'Notification-only: gateway recovery event auto-resolved on creation.',
        };
        mockAlertRepo.create.mockReturnValue(createdOnlineAlert);
        mockAlertRepo.save.mockImplementation(async (alert: any) => ({
          ...alert,
          gateway: mockGw,
        }));

        const result = await service.handleGatewayStatusChange(mockGw, true);

        // Verify open offline alert was resolved
        expect(openOfflineAlert.isResolved).toBe(true);
        expect(openOfflineAlert.resolutionNotes).toContain(
          'Auto-resolved: Gateway reconnected',
        );
        expect(mockAlertRepo.save).toHaveBeenCalledWith(openOfflineAlert);

        // Verify alert:updated emitted for resolved offline alert
        expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
          'alert:updated',
          expect.objectContaining({
            id: openOfflineAlert.id,
            isResolved: true,
          }),
        );
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:updated',
          expect.objectContaining({
            id: openOfflineAlert.id,
            isResolved: true,
          }),
        );

        // Verify GATEWAY_ONLINE alert was created as immediately resolved
        expect(result).toBeDefined();
        expect(result?.type).toBe(AlertType.GATEWAY_ONLINE);
        expect(result?.severity).toBe(AlertSeverity.LOW);
        expect(mockAlertRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({
            gatewayId: mockGw.id,
            binId: null,
            type: AlertType.GATEWAY_ONLINE,
            severity: AlertSeverity.LOW,
            isResolved: true,
            resolutionNotes: expect.stringContaining('Notification-only'),
          }),
        );
        expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
          'alert:created',
          expect.objectContaining({
            gatewayId: mockGw.id,
            type: AlertType.GATEWAY_ONLINE,
            isResolved: true,
          }),
        );
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:created',
          expect.objectContaining({
            gatewayId: mockGw.id,
            type: AlertType.GATEWAY_ONLINE,
            isResolved: true,
          }),
        );
      });

      it('should auto-resolve prior unresolved GATEWAY_ONLINE alerts during gateway flapping to prevent unbounded accumulation', async () => {
        // Simulate a prior unresolved GATEWAY_ONLINE alert from a previous reconnect
        const priorOnlineAlert: any = {
          id: 'alert-gw-prior-online',
          gatewayId: mockGw.id,
          type: AlertType.GATEWAY_ONLINE,
          severity: AlertSeverity.LOW,
          message: 'Gateway is back online',
          isResolved: false,
          isAcknowledged: false,
          resolutionNotes: null,
        };

        // find() for open GATEWAY_OFFLINE alerts (none)
        mockAlertRepo.find.mockResolvedValueOnce([]);
        // find() for prior unresolved GATEWAY_ONLINE alerts
        mockAlertRepo.find.mockResolvedValueOnce([priorOnlineAlert]);

        const createdOnlineAlert = {
          id: 'alert-gw-new-online',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_ONLINE,
          severity: AlertSeverity.LOW,
          isResolved: true,
          triggeredAt: new Date(),
          resolvedAt: new Date(),
        };
        mockAlertRepo.create.mockReturnValue(createdOnlineAlert);
        mockAlertRepo.save.mockImplementation(async (alert: any) => ({
          ...alert,
          gateway: mockGw,
        }));

        await service.handleGatewayStatusChange(mockGw, true);

        // Verify prior GATEWAY_ONLINE alert was auto-resolved
        expect(priorOnlineAlert.isResolved).toBe(true);
        expect(priorOnlineAlert.resolutionNotes).toContain(
          'superseded by a newer gateway recovery event',
        );
        expect(mockAlertRepo.save).toHaveBeenCalledWith(priorOnlineAlert);
      });

      it('should auto-resolve open offline alert but suppress GATEWAY_ONLINE alert if gatewayOnlineAlert setting is false', async () => {
        mockSettingsService.getCategory.mockResolvedValueOnce({
          values: {
            gatewayOfflineAlert: true,
            gatewayOnlineAlert: false,
            notifySuperAdminGatewayAlerts: true,
            notifySubAdminGatewayAlerts: true,
          },
        });
        const openOfflineAlert: any = {
          id: 'alert-gw-open',
          gatewayId: mockGw.id,
          type: AlertType.GATEWAY_OFFLINE,
          isResolved: false,
          isAcknowledged: false,
          resolutionNotes: null,
        };
        mockAlertRepo.find.mockResolvedValueOnce([openOfflineAlert]);
        // find() for prior unresolved GATEWAY_ONLINE alerts
        mockAlertRepo.find.mockResolvedValueOnce([]);

        const result = await service.handleGatewayStatusChange(mockGw, true);

        expect(openOfflineAlert.isResolved).toBe(true);
        expect(result).toBeNull();
        expect(mockAlertRepo.create).not.toHaveBeenCalled();
      });

      it('should respect notifySuperAdminGatewayAlerts and notifySubAdminGatewayAlerts flags', async () => {
        mockSettingsService.getCategory.mockResolvedValueOnce({
          values: {
            gatewayOfflineAlert: true,
            gatewayOnlineAlert: true,
            notifySuperAdminGatewayAlerts: false,
            notifySubAdminGatewayAlerts: true,
          },
        });
        mockAlertRepo.findOne.mockResolvedValueOnce(null);
        mockAlertRepo.create.mockReturnValue({
          id: 'alert-gw-offline-no-super',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_OFFLINE,
          severity: AlertSeverity.HIGH,
          triggeredAt: new Date(),
        });
        mockAlertRepo.save.mockResolvedValue({
          id: 'alert-gw-offline-no-super',
          gatewayId: mockGw.id,
          binId: null,
          type: AlertType.GATEWAY_OFFLINE,
          severity: AlertSeverity.HIGH,
          triggeredAt: new Date(),
          gateway: mockGw,
        });

        await service.handleGatewayStatusChange(mockGw, false);

        expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:created',
          expect.anything(),
        );
      });
    });

    describe('resolve & acknowledge for Gateway Alerts', () => {
      it('should allow SUB_ADMIN in same district to resolve gateway alert', async () => {
        const mockGwAlert = {
          id: 'alert-gw-1',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-1',
          binId: null,
          isResolved: false,
          isAcknowledged: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });
        mockManager.findOne.mockResolvedValueOnce({
          id: 'gw-1',
          district: 'Daun Penh',
          locationName: 'Daun Penh Station',
          deletedAt: null,
        });
        mockManager.findOneOrFail.mockResolvedValueOnce({
          ...mockGwAlert,
          isResolved: true,
          resolvedBy: mockSubAdminUser.userId,
          gateway: { district: 'Daun Penh' },
        });

        const result = await service.resolve('alert-gw-1', mockSubAdminUser, {
          resolutionNotes: 'Gateway antenna fixed',
        });

        expect(result.isResolved).toBe(true);
        expect(mockManager.save).toHaveBeenCalled();
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:updated',
          expect.objectContaining({ id: 'alert-gw-1', isResolved: true }),
        );
      });

      it('should throw ForbiddenException if SUB_ADMIN attempts to resolve gateway alert outside district', async () => {
        const mockGwAlert = {
          id: 'alert-gw-outside',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-outside',
          binId: null,
          isResolved: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });
        mockManager.findOne.mockResolvedValueOnce({
          id: 'gw-outside',
          district: 'Sen Sok',
          locationName: 'Building B, Sen Sok',
          deletedAt: null,
        });

        await expect(
          service.resolve('alert-gw-outside', mockSubAdminUser),
        ).rejects.toThrow(ForbiddenException);
      });

      it('should throw NotFoundException if OWNER attempts to resolve gateway alert', async () => {
        const mockGwAlert = {
          id: 'alert-gw-owner-resolve',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-1',
          binId: null,
          isResolved: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });

        await expect(
          service.resolve('alert-gw-owner-resolve', mockOwnerUser),
        ).rejects.toThrow(NotFoundException);
      });

      it('should throw BadRequestException if resolving alert for soft-deleted gateway', async () => {
        const mockGwAlert = {
          id: 'alert-gw-deleted',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-deleted',
          binId: null,
          isResolved: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });
        mockManager.findOne.mockResolvedValueOnce({
          id: 'gw-deleted',
          deletedAt: new Date(),
        });

        await expect(
          service.resolve('alert-gw-deleted', mockSuperAdminUser),
        ).rejects.toThrow(BadRequestException);
      });

      it('should allow SUB_ADMIN in same district to acknowledge gateway alert', async () => {
        const mockGwAlert = {
          id: 'alert-gw-ack',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-1',
          binId: null,
          isAcknowledged: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });
        mockManager.findOne.mockResolvedValueOnce({
          id: 'gw-1',
          district: 'Daun Penh',
          locationName: 'Station 1, Daun Penh',
          deletedAt: null,
        });
        mockManager.findOneOrFail.mockResolvedValueOnce({
          ...mockGwAlert,
          isAcknowledged: true,
          acknowledgedBy: mockSubAdminUser.userId,
          gateway: { district: 'Daun Penh' },
        });

        const result = await service.acknowledge(
          'alert-gw-ack',
          mockSubAdminUser,
          {
            note: 'Investigating power supply',
          },
        );

        expect(result.isAcknowledged).toBe(true);
        expect(mockManager.save).toHaveBeenCalled();
        expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
          'Daun Penh',
          'alert:updated',
          expect.objectContaining({ id: 'alert-gw-ack', isAcknowledged: true }),
        );
      });

      it('should throw ForbiddenException if SUB_ADMIN attempts to acknowledge gateway alert outside district', async () => {
        const mockGwAlert = {
          id: 'alert-gw-ack-outside',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-outside',
          binId: null,
          isAcknowledged: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });
        mockManager.findOne.mockResolvedValueOnce({
          id: 'gw-outside',
          district: 'Sen Sok',
          locationName: 'Building B, Sen Sok',
          deletedAt: null,
        });

        await expect(
          service.acknowledge('alert-gw-ack-outside', mockSubAdminUser),
        ).rejects.toThrow(ForbiddenException);
      });

      it('should throw NotFoundException if OWNER attempts to acknowledge gateway alert', async () => {
        const mockGwAlert = {
          id: 'alert-gw-owner-ack',
          type: AlertType.GATEWAY_OFFLINE,
          gatewayId: 'gw-1',
          binId: null,
          isAcknowledged: false,
        };

        mockQueryBuilder.getOne.mockResolvedValueOnce({ ...mockGwAlert });

        await expect(
          service.acknowledge('alert-gw-owner-ack', mockOwnerUser),
        ).rejects.toThrow(NotFoundException);
      });
    });

    describe('bulkResolve with gatewayId', () => {
      it('should bulk resolve alerts for a gatewayId', async () => {
        mockAlertRepo.find.mockResolvedValue([]);
        mockQueryBuilder.getMany.mockResolvedValue([
          { id: 'alert-gw-1', gatewayId: 'gw-1' },
          { id: 'alert-gw-2', gatewayId: 'gw-1' },
        ]);
        mockAlertRepo.update.mockResolvedValue({ affected: 2 });

        const res = await service.bulkResolve(
          {
            gatewayId: 'gw-1',
            resolutionNotes: 'Gateways restored',
          },
          mockSuperAdminUser,
        );

        expect(res.resolvedCount).toBe(2);
        expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
          'alert.gatewayId = :gatewayId',
          { gatewayId: 'gw-1' },
        );
      });
    });
  });
});
