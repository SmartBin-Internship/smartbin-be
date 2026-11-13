import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, In } from 'typeorm';
import { CollectorsService } from './collectors.service';
import { User, UserRole } from '../users/entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { Alert, AlertType } from '../alerts/entities/alert.entity';
import { CollectionLog } from './entities/collection_log.entity';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';
import { WebsocketService } from '../websocket/websocket.service';

describe('CollectorsService', () => {
  let service: CollectorsService;

  const mockUserQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const mockUserRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockUserQueryBuilder),
  };

  const mockBinRepo = {
    findOne: jest.fn(),
  };

  const mockBinStatusRepo = {
    findOne: jest.fn(),
    save: jest.fn(),
  };

  const mockAlertRepo = {
    update: jest.fn(),
  };

  const mockCollectionLogQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const mockCollectionLogRepo = {
    createQueryBuilder: jest
      .fn()
      .mockReturnValue(mockCollectionLogQueryBuilder),
  };

  const mockDataSource = {
    transaction: jest.fn(),
  };

  // ✅ NEW: mock WebsocketService (required constructor dependency)
  const mockWebsocketService = {
    emitToOwner: jest.fn(),
    emitToAdmins: jest.fn(),
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUserRepo.createQueryBuilder.mockReturnValue(mockUserQueryBuilder);
    mockCollectionLogRepo.createQueryBuilder.mockReturnValue(
      mockCollectionLogQueryBuilder,
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CollectorsService,
        { provide: DataSource, useValue: mockDataSource },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: getRepositoryToken(SmartBin), useValue: mockBinRepo },
        { provide: getRepositoryToken(BinStatus), useValue: mockBinStatusRepo },
        { provide: getRepositoryToken(Alert), useValue: mockAlertRepo },
        {
          provide: getRepositoryToken(CollectionLog),
          useValue: mockCollectionLogRepo,
        },
        // ✅ NEW: provide the required WebsocketService
        { provide: WebsocketService, useValue: mockWebsocketService },
      ],
    }).compile();

    service = module.get<CollectorsService>(CollectorsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createCollector', () => {
    const dto = {
      name: 'Collector 1',
      email: 'Collector@Test.com', // mixed case to verify normalization
      password: 'password123',
      phone: '1234567890',
    };

    it('should create collector successfully for super admin and normalize email', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      mockUserRepo.create.mockImplementation((data) => ({
        id: 'c1',
        ...data,
      }));
      mockUserRepo.save.mockImplementation((data) =>
        Promise.resolve({ ...data, id: 'c1' }),
      );

      const res = await service.createCollector(dto);

      expect(res).toHaveProperty('id', 'c1');
      expect((res as any).passwordHash).toBeUndefined();
      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'collector@test.com' },
      });
      expect(res.email).toBe('collector@test.com');
      expect(res.role).toBe(UserRole.COLLECTOR);
    });

    it('should auto-assign Sub-Admin district if omitted', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      mockUserRepo.create.mockImplementation((data) => ({ id: 'c1', ...data }));
      mockUserRepo.save.mockImplementation((data) => Promise.resolve(data));

      const res = await service.createCollector(dto, subAdmin);
      expect(res.district).toBe('Daun Penh');
    });

    it('should throw ForbiddenException if Sub-Admin specifies another district', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      await expect(
        service.createCollector({ ...dto, district: 'Toul Kork' }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should extract district from location route string', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      mockUserRepo.create.mockImplementation((data) => ({ id: 'c1', ...data }));
      mockUserRepo.save.mockImplementation((data) => Promise.resolve(data));

      const res = await service.createCollector({
        ...dto,
        location: 'Route 03 - Toul Kork',
      });
      expect(res.district).toBe('Toul Kork');
    });

    it('should throw ConflictException if email exists', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'existing' });
      await expect(service.createCollector(dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should validate password against settingsService if injected', async () => {
      const mockSettings = {
        validatePassword: jest
          .fn()
          .mockRejectedValueOnce(
            new BadRequestException(
              'Password must contain at least one special character',
            ),
          ),
      };

      // ✅ FIX: constructor order is
      // (dataSource, userRepo, binRepo, binStatusRepo, alertRepo,
      //  collectionLogRepo, websocketService, settingsService?)
      const customService = new CollectorsService(
        mockDataSource as any,
        mockUserRepo as any,
        mockBinRepo as any,
        mockBinStatusRepo as any,
        mockAlertRepo as any,
        mockCollectionLogRepo as any,
        mockWebsocketService as any, // <-- websocket BEFORE settings
        mockSettings as any,
      );

      mockUserRepo.findOne.mockResolvedValueOnce(null);

      await expect(customService.createCollector(dto)).rejects.toThrow(
        'Password must contain at least one special character',
      );
      expect(mockSettings.validatePassword).toHaveBeenCalledWith('password123');
    });
  });

  describe('findAllCollectors', () => {
    it('should return list of collectors with filters for super admin', async () => {
      mockUserQueryBuilder.getMany.mockResolvedValue([
        { id: 'c1', role: UserRole.COLLECTOR },
      ]);
      const res = await service.findAllCollectors('search', true);
      expect(res).toEqual([{ id: 'c1', role: UserRole.COLLECTOR }]);
      expect(mockUserQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(user.name ILIKE :search OR user.email ILIKE :search OR user.phone ILIKE :search)',
        { search: '%search%' },
      );
      expect(mockUserQueryBuilder.andWhere).toHaveBeenCalledWith(
        'user.isActive = :isActive',
        { isActive: true },
      );
    });

    it('should apply district filtering for Sub-Admin', async () => {
      mockUserQueryBuilder.getMany.mockResolvedValue([
        { id: 'c1', role: UserRole.COLLECTOR, district: 'Daun Penh' },
      ]);
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      const res = await service.findAllCollectors(
        undefined,
        undefined,
        subAdmin,
      );

      // The service uses buildDistrictWhereClause which produces a SQL string.
      // We verify andWhere was called with district-related SQL and params.
      expect(mockUserQueryBuilder.andWhere).toHaveBeenCalled();
      const calls = mockUserQueryBuilder.andWhere.mock.calls;
      const districtCall = calls.find(
        (call) =>
          typeof call[0] === 'string' &&
          call[0].includes('user.district') &&
          call[1]?.subAdminDist,
      );
      expect(districtCall).toBeDefined();
      expect(districtCall![1].subAdminDist).toEqual(
        getCanonicalDistrictVariants('Daun Penh'),
      );
      expect(res).toHaveLength(1);
    });
  });

  describe('findCollectorById', () => {
    it('should return collector if found for super admin', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        role: UserRole.COLLECTOR,
      });
      const res = await service.findCollectorById('c1');
      expect(res).toEqual({ id: 'c1', role: UserRole.COLLECTOR });
    });

    it('should return collector for Sub-Admin in matching district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        role: UserRole.COLLECTOR,
        district: 'Daun Penh',
      });
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      const res = await service.findCollectorById('c1', subAdmin);
      expect(res.id).toBe('c1');
    });

    it('should throw NotFoundException for Sub-Admin if collector in different district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        role: UserRole.COLLECTOR,
        district: 'Toul Kork',
      });
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      await expect(service.findCollectorById('c1', subAdmin)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException if not found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findCollectorById('c1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateCollector', () => {
    it('should update collector successfully for super admin', async () => {
      const collector = {
        id: 'c1',
        email: 'old@test.com',
        role: UserRole.COLLECTOR,
        district: 'Daun Penh',
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);
      mockUserRepo.findOne.mockResolvedValueOnce(null); // email check
      mockUserRepo.save.mockImplementation((data) =>
        Promise.resolve({ ...data }),
      );

      const res = await service.updateCollector('c1', {
        name: 'Updated',
        email: 'new@test.com',
      });
      expect(res).toHaveProperty('name', 'Updated');
      expect(res.email).toBe('new@test.com');
    });

    it('should throw ForbiddenException if Sub-Admin attempts to update collector in other district', async () => {
      const collector = {
        id: 'c1',
        email: 'old@test.com',
        role: UserRole.COLLECTOR,
        district: 'Toul Kork',
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);

      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      await expect(
        service.updateCollector('c1', { name: 'Hacked' }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if Sub-Admin attempts to transfer collector to another district', async () => {
      const collector = {
        id: 'c1',
        email: 'old@test.com',
        role: UserRole.COLLECTOR,
        district: 'Daun Penh',
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);

      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      await expect(
        service.updateCollector('c1', { district: 'Chamkar Mon' }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ConflictException if new email is in use', async () => {
      const collector = {
        id: 'c1',
        email: 'old@test.com',
        role: UserRole.COLLECTOR,
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c2',
        email: 'new@test.com',
      });

      await expect(
        service.updateCollector('c1', { email: 'new@test.com' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('deleteCollector', () => {
    it('should delete collector for super admin', async () => {
      const collector = { id: 'c1', role: UserRole.COLLECTOR };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);
      mockUserRepo.remove.mockResolvedValueOnce(true);

      const res = await service.deleteCollector('c1');
      expect(res).toEqual({
        message: 'Collector with ID c1 deleted successfully',
      });
    });

    it('should allow Sub-Admin to delete collector in their own district', async () => {
      const collector = {
        id: 'c1',
        role: UserRole.COLLECTOR,
        district: 'Daun Penh',
      };
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);
      mockUserRepo.remove.mockResolvedValueOnce(true);

      const res = await service.deleteCollector('c1', subAdmin);
      expect(res).toEqual({
        message: 'Collector with ID c1 deleted successfully',
      });
    });

    it('should throw ForbiddenException if Sub-Admin attempts to delete collector in other district', async () => {
      const collector = {
        id: 'c1',
        role: UserRole.COLLECTOR,
        district: 'Toul Kork',
      };
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);

      await expect(service.deleteCollector('c1', subAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('createCollectionLog', () => {
    const dto = {
      binId: 'bin-1',
      fillLevelBefore: 85,
      paidAmount: 50,
      idempotencyKey: 'key-123',
    };

    const collectorUser = {
      userId: 'collector-1',
      email: 'c@smartbin.io',
      role: UserRole.COLLECTOR,
    };

    const subAdminUser = {
      userId: 'sub-1',
      email: 'sub@smartbin.io',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };

    const superAdminUser = {
      userId: 'admin-1',
      email: 'admin@smartbin.io',
      role: UserRole.SUPER_ADMIN,
    };

    /**
     * Helper to build a fresh transaction mock with explicitly ordered
     * findOne results for BinStatus and idempotency CollectionLog.
     */
    const setupTransactionMock = ({
      binStatus = { id: 'bs-1', fillLevelPct: 85, status: BinStatusEnum.FULL },
      existingLog = null,
    }: {
      binStatus?: any;
      existingLog?: any;
    } = {}) => {
      const mockTx = {
        findOne: jest
          .fn()
          .mockImplementationOnce(() => Promise.resolve(binStatus)) // BinStatus
          .mockImplementationOnce(() => Promise.resolve(existingLog)), // idempotency
        create: jest.fn().mockImplementation((entity, data) => ({
          id: entity === Alert ? 'alert-1' : 'log-1',
          ...data,
        })),
        save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      mockDataSource.transaction.mockImplementation(async (cb) => cb(mockTx));
      return mockTx;
    };

    it('should allow COLLECTOR to create log, reset bin status, and emit an ACTIVE BIN_COLLECTED alert', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        district: 'Daun Penh',
        ownerId: 'owner-1',
        name: 'Bin One',
      });

      const mockTx = setupTransactionMock();

      const res = await service.createCollectionLog(collectorUser, dto);

      expect(res).toBeDefined();

      // Bin status reset
      expect(mockTx.save).toHaveBeenCalled();

      // Old capacity alerts resolved
      expect(mockTx.update).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          binId: 'bin-1',
          isResolved: false,
          type: In([AlertType.BIN_FULL, AlertType.BIN_WARNING]),
        }),
        expect.objectContaining({ isResolved: true }),
      );

      // BIN_COLLECTED notification must be created as ACTIVE so it appears
      // on owner-facing unresolved/active alert endpoints.
      const alertCreateCall = mockTx.create.mock.calls.find(
        ([entity, data]) =>
          entity === Alert && data.type === AlertType.BIN_COLLECTED,
      );
      expect(alertCreateCall).toBeDefined();
      const collectedAlertData = alertCreateCall![1];

      expect(collectedAlertData).toMatchObject({
        binId: 'bin-1',
        type: AlertType.BIN_COLLECTED,
        isResolved: false,
        isAcknowledged: false,
      });
      expect(collectedAlertData.resolvedAt).toBeUndefined();
      expect(collectedAlertData.triggeredAt).toBeInstanceOf(Date);

      // And it must actually be persisted
      const savedAlert = mockTx.save.mock.calls.find(
        ([entity]) => entity?.type === AlertType.BIN_COLLECTED,
      );
      expect(savedAlert).toBeDefined();

      // ✅ NEW: assert owner-facing WebSocket emits
      expect(mockWebsocketService.emitToOwner).toHaveBeenCalledWith(
        'owner-1',
        'bin:updated',
        expect.objectContaining({
          binId: 'bin-1',
          reason: 'collected',
        }),
      );
      expect(mockWebsocketService.emitToOwner).toHaveBeenCalledWith(
        'owner-1',
        'alert:created',
        expect.objectContaining({
          binId: 'bin-1',
          type: AlertType.BIN_COLLECTED,
        }),
      );
      expect(mockWebsocketService.emitToOwner).toHaveBeenCalledWith(
        'owner-1',
        'alerts-updated',
        expect.objectContaining({
          binId: 'bin-1',
          reason: 'collected',
        }),
      );
    });

    it('should reject a collector from collecting a bin in another district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        district: 'Toul Kork',
        ownerId: 'owner-1',
        name: 'Bin One',
      });

      await expect(
        service.createCollectionLog(collectorUser, dto),
      ).rejects.toThrow(ForbiddenException);
      expect(mockDataSource.transaction).not.toHaveBeenCalled();
    });

    it('should not emit WebSocket events on idempotent replay', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        district: 'Daun Penh',
        ownerId: 'owner-1',
        name: 'Bin One',
      });

      setupTransactionMock({
        existingLog: { id: 'existing-log', idempotencyKey: 'key-123' },
      });

      await service.createCollectionLog(collectorUser, dto);

      // ✅ NEW: no owner emits on replay
      expect(mockWebsocketService.emitToOwner).not.toHaveBeenCalled();
    });

    it('should reject COLLECTOR trying to record collection for another collectorId with BadRequestException', async () => {
      await expect(
        service.createCollectionLog(collectorUser, {
          ...dto,
          collectorId: 'other-collector',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject admin recording collection without collectorId with BadRequestException', async () => {
      await expect(
        service.createCollectionLog(superAdminUser, dto),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject admin recording collection for non-existent collector with NotFoundException', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.createCollectionLog(superAdminUser, {
          ...dto,
          collectorId: 'unknown-collector',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject admin recording collection for inactive collector with BadRequestException', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c-inactive',
        name: 'Inactive Collector',
        role: UserRole.COLLECTOR,
        isActive: false,
      });

      await expect(
        service.createCollectionLog(superAdminUser, {
          ...dto,
          collectorId: 'c-inactive',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow SUB_ADMIN to record collection on behalf of collector for bin in their district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        district: 'Daun Penh',
        ownerId: 'owner-1',
      });

      setupTransactionMock();

      const res = await service.createCollectionLog(subAdminUser, {
        ...dto,
        collectorId: 'collector-1',
      });
      expect(res).toBeDefined();
    });

    it('should reject SUB_ADMIN attempting to record collection for bin outside their district with ForbiddenException', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-foreign',
        district: 'Chamkar Mon',
        ownerId: 'owner-1',
      });

      await expect(
        service.createCollectionLog(subAdminUser, {
          binId: 'bin-foreign',
          fillLevelBefore: 90,
          collectorId: 'collector-1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject SUB_ADMIN attempting to record collection for bin with substring matching district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-substring',
        district: 'Stueng Mean Chey',
        ownerId: 'owner-1',
      });

      const meanCheySubAdmin = {
        userId: 'sub-mean-chey',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Mean Chey',
      };

      await expect(
        service.createCollectionLog(meanCheySubAdmin, {
          binId: 'bin-substring',
          fillLevelBefore: 90,
          collectorId: 'collector-1',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should return existing log if idempotencyKey matches', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
        district: 'Daun Penh',
      });

      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        district: 'Daun Penh',
        ownerId: 'owner-1',
      });

      const existingLog = {
        id: 'existing-log',
        idempotencyKey: 'key-123',
      };
      setupTransactionMock({ existingLog });

      const res = await service.createCollectionLog(collectorUser, dto);
      expect(res).toEqual(existingLog);
    });

    it('should throw NotFoundException if bin does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        name: 'Collector 1',
        role: UserRole.COLLECTOR,
        isActive: true,
      });

      mockBinRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.createCollectionLog(collectorUser, dto),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findAllCollectionLogs', () => {
    it('should return logs with query filters', async () => {
      mockCollectionLogQueryBuilder.getMany.mockResolvedValue([
        { id: 'log-1' },
      ]);

      const res = await service.findAllCollectionLogs({
        binId: 'bin-1',
        collectorId: 'c1',
        ownerId: 'o1',
      });
      expect(res).toEqual([{ id: 'log-1' }]);
      expect(mockCollectionLogQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.binId = :binId',
        { binId: 'bin-1' },
      );
      expect(mockCollectionLogQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.collectorId = :collectorId',
        { collectorId: 'c1' },
      );
      expect(mockCollectionLogQueryBuilder.andWhere).toHaveBeenCalledWith(
        'log.ownerId = :ownerId',
        { ownerId: 'o1' },
      );
    });

    it('should filter collection logs by district for SUB_ADMIN', async () => {
      mockCollectionLogQueryBuilder.getMany.mockResolvedValue([
        { id: 'log-1' },
      ]);

      const subAdminUser = {
        userId: 'sub-1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      const res = await service.findAllCollectionLogs({}, subAdminUser);
      expect(res).toHaveLength(1);

      const calls = mockCollectionLogQueryBuilder.andWhere.mock.calls;
      const districtCall = calls.find(
        (call) =>
          typeof call[0] === 'string' &&
          call[0].includes('bin.district') &&
          call[1]?.subAdminDist,
      );
      expect(districtCall).toBeDefined();
      expect(districtCall![1].subAdminDist).toEqual(
        getCanonicalDistrictVariants('Daun Penh'),
      );
    });

    it('should fail closed for SUB_ADMIN without assigned district in findAllCollectionLogs', async () => {
      mockCollectionLogQueryBuilder.getMany.mockResolvedValue([]);

      const noDistrictSubAdmin = {
        userId: 'sub-no-dist',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: null,
      };

      const res = await service.findAllCollectionLogs({}, noDistrictSubAdmin);
      expect(res).toHaveLength(0);
      expect(mockCollectionLogQueryBuilder.andWhere).toHaveBeenCalledWith(
        '1 = 0',
      );
    });
  });
});
