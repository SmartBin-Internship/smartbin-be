import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository, ObjectLiteral, DataSource, In } from 'typeorm';
import { GatewaysService, RequestUser } from './gateways.service';
import { Gateway } from './entities/gateway.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { AlertsService } from '../alerts/alerts.service';
import { WebsocketService } from '../websocket/websocket.service';
import { UserRole } from '../users/entities/user.entity';
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';

interface DbErrorWithCode extends Error {
  code: string;
}

type MockRepository<T extends ObjectLiteral = any> = Partial<
  Record<keyof Repository<T>, jest.Mock>
>;

type MockQueryBuilder = {
  where: jest.Mock;
  andWhere: jest.Mock;
  innerJoin: jest.Mock;
  leftJoinAndSelect: jest.Mock;
  select: jest.Mock;
  orderBy: jest.Mock;
  getRawOne: jest.Mock;
  getRawMany: jest.Mock;
  getOne: jest.Mock;
  getMany: jest.Mock;
  getCount: jest.Mock;
  skip: jest.Mock;
  take: jest.Mock;
  update: jest.Mock;
  set: jest.Mock;
  returning: jest.Mock;
  execute: jest.Mock;
};

const createMockQueryBuilder = (
  overrides: Partial<MockQueryBuilder> = {},
): MockQueryBuilder => {
  const qb: MockQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getRawOne: jest.fn().mockResolvedValue(null),
    getRawMany: jest.fn().mockResolvedValue([]),
    getOne: jest.fn().mockResolvedValue(null),
    getMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn().mockResolvedValue(0),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    returning: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 0, raw: [] }),
    ...overrides,
  };
  return qb;
};

describe('GatewaysService', () => {
  let service: GatewaysService;
  let gatewayRepo: MockRepository<Gateway>;
  let binRepo: MockRepository<SmartBin>;
  let mockTransactionalEntityManager: {
    findOne: jest.Mock;
    findBy: jest.Mock;
    update: jest.Mock;
    softDelete: jest.Mock;
    restore: jest.Mock;
    save: jest.Mock;
  };
  let mockDataSource: {
    transaction: jest.Mock;
  };
  let mockAlertsService: {
    handleGatewayStatusChange: jest.Mock;
  };
  let mockWebsocketService: {
    emitToSuperAdmins: jest.Mock;
    emitToDistrict: jest.Mock;
  };
  let mockGateway: Gateway;

  const mockAdminUser: RequestUser = {
    userId: 'admin-uuid-1',
    email: 'admin@smartbin.io',
    role: UserRole.SUPER_ADMIN,
  };

  const mockOwnerUser: RequestUser = {
    userId: 'owner-uuid-1',
    email: 'owner@smartbin.io',
    role: UserRole.OWNER,
  };

  beforeEach(async () => {
    mockAlertsService = {
      handleGatewayStatusChange: jest.fn().mockResolvedValue(null),
    };

    mockWebsocketService = {
      emitToSuperAdmins: jest.fn(),
      emitToDistrict: jest.fn(),
    };

    mockGateway = {
      id: 'gw-uuid-1',
      eui: 'AA555A0000000001',
      name: 'Gateway North 01',
      description: 'Main rooftop gateway',
      locationName: 'Building A, Floor 5',
      latitude: 10.762622,
      longitude: 106.660172,
      isOnline: true,
      lastSeenAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
      bins: [],
      alerts: [],
    };

    gatewayRepo = {
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      count: jest.fn(),
      restore: jest.fn(),
      softDelete: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    binRepo = {
      findOne: jest.fn(),
      findBy: jest.fn(),
      update: jest.fn(),
      createQueryBuilder: jest.fn(),
    };

    mockTransactionalEntityManager = {
      findOne: jest
        .fn()
        .mockImplementation(
          (entityClass: unknown, options: unknown): Promise<unknown> => {
            if (entityClass === Gateway) {
              return Promise.resolve(gatewayRepo.findOne?.(options) as unknown);
            }
            if (entityClass === SmartBin) {
              return Promise.resolve(binRepo.findOne?.(options) as unknown);
            }
            return Promise.resolve(null);
          },
        ),
      findBy: jest
        .fn()
        .mockImplementation(
          (entityClass: unknown, options: unknown): Promise<unknown> => {
            if (entityClass === SmartBin) {
              return Promise.resolve(binRepo.findBy?.(options) as unknown);
            }
            return Promise.resolve([]);
          },
        ),
      update: jest
        .fn()
        .mockImplementation(
          (
            entityClass: unknown,
            criteria: unknown,
            partialEntity: unknown,
          ): Promise<unknown> => {
            if (entityClass === SmartBin) {
              return Promise.resolve(
                binRepo.update?.(criteria, partialEntity) as unknown,
              );
            }
            return Promise.resolve({ raw: [], affected: 1 });
          },
        ),
      softDelete: jest.fn().mockResolvedValue({ raw: [], affected: 1 }),
      restore: jest.fn().mockResolvedValue({ raw: [], affected: 1 }),
      save: jest
        .fn()
        .mockImplementation(
          (_entityClass: unknown, entity: unknown): Promise<unknown> =>
            Promise.resolve(entity || mockGateway),
        ),
    };

    mockDataSource = {
      transaction: jest
        .fn()
        .mockImplementation(
          (
            cb: (
              manager: typeof mockTransactionalEntityManager,
            ) => Promise<unknown>,
          ): Promise<unknown> => cb(mockTransactionalEntityManager),
        ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GatewaysService,
        { provide: getRepositoryToken(Gateway), useValue: gatewayRepo },
        { provide: getRepositoryToken(SmartBin), useValue: binRepo },
        { provide: DataSource, useValue: mockDataSource },
        { provide: AlertsService, useValue: mockAlertsService },
        { provide: WebsocketService, useValue: mockWebsocketService },
      ],
    }).compile();

    service = module.get<GatewaysService>(GatewaysService);
  });

  describe('create', () => {
    it('should successfully register a new gateway', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);
      gatewayRepo.create!.mockReturnValue(mockGateway);
      gatewayRepo.save!.mockResolvedValue(mockGateway);

      const result = await service.create({
        eui: 'AA555A0000000001',
        name: 'Gateway North 01',
        description: 'Main rooftop gateway',
        locationName: 'Building A, Floor 5',
        latitude: 10.762622,
        longitude: 106.660172,
      });

      expect(result).toEqual(mockGateway);
      expect(gatewayRepo.findOne).toHaveBeenCalledWith({
        where: { eui: 'AA555A0000000001' },
        withDeleted: true,
      });
      expect(gatewayRepo.create).toHaveBeenCalled();
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should throw ConflictException if EUI is already active', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);

      await expect(
        service.create({
          eui: 'AA555A0000000001',
          name: 'Another Gateway',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should restore and update a soft-deleted gateway atomically in a transaction if same EUI is re-registered', async () => {
      const softDeletedGateway = {
        ...mockGateway,
        deletedAt: new Date(),
      };
      gatewayRepo.findOne!.mockResolvedValue(softDeletedGateway);
      mockTransactionalEntityManager.restore.mockResolvedValue({
        raw: [],
        affected: 1,
      });
      mockTransactionalEntityManager.save.mockImplementation(
        (_entityClass, entity) =>
          Promise.resolve({
            ...entity,
            name: 'Restored Gateway',
            deletedAt: null,
          }),
      );

      const result = await service.create({
        eui: 'AA555A0000000001',
        name: 'Restored Gateway',
      });

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockTransactionalEntityManager.restore).toHaveBeenCalledWith(
        Gateway,
        softDeletedGateway.id,
      );
      expect(mockTransactionalEntityManager.save).toHaveBeenCalledWith(
        Gateway,
        expect.objectContaining({
          name: 'Restored Gateway',
          deletedAt: null,
        }),
      );
      expect(result.name).toEqual('Restored Gateway');
      expect(result.deletedAt).toBeNull();
    });

    it('should abort transaction and propagate error if atomic save fails during re-registration', async () => {
      const softDeletedGateway = {
        ...mockGateway,
        deletedAt: new Date(),
      };
      gatewayRepo.findOne!.mockResolvedValue(softDeletedGateway);
      mockTransactionalEntityManager.save.mockRejectedValue(
        new Error('Database connection lost during transaction'),
      );

      await expect(
        service.create({
          eui: 'AA555A0000000001',
          name: 'Restored Gateway',
        }),
      ).rejects.toThrow('Database connection lost during transaction');

      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it('should catch PostgreSQL 23505 unique constraint violation on concurrent create and throw ConflictException', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);
      gatewayRepo.create!.mockReturnValue(mockGateway);
      const dbError = new Error(
        'duplicate key value violates unique constraint',
      ) as DbErrorWithCode;
      dbError.code = '23505';
      gatewayRepo.save!.mockRejectedValue(dbError);

      await expect(
        service.create({
          eui: 'AA555A0000000001',
          name: 'Gateway North 01',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('should rethrow unexpected database errors during create', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);
      gatewayRepo.create!.mockReturnValue(mockGateway);
      gatewayRepo.save!.mockRejectedValue(new Error('Connection lost'));

      await expect(
        service.create({
          eui: 'AA555A0000000001',
          name: 'Gateway North 01',
        }),
      ).rejects.toThrow('Connection lost');
    });
  });

  describe('getStats', () => {
    it('should return aggregated stats for gateways for Super Admin', async () => {
      gatewayRepo.count!.mockResolvedValueOnce(5);

      const gwQb = createMockQueryBuilder({
        getCount: jest.fn().mockResolvedValue(3),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(gwQb as any);

      const binQb = createMockQueryBuilder({
        getCount: jest.fn().mockResolvedValue(12),
      });
      binRepo.createQueryBuilder!.mockReturnValue(binQb as any);

      const stats = await service.getStats(mockAdminUser);

      expect(stats).toEqual({
        total: 5,
        online: 3,
        offline: 2,
        totalConnectedBins: 12,
      });
      expect(gatewayRepo.count).toHaveBeenCalled();
      expect(gwQb.where).toHaveBeenCalledWith('gateway.isOnline = :isOnline', {
        isOnline: true,
      });
      expect(gwQb.andWhere).toHaveBeenCalledWith(
        'gateway.lastSeenAt IS NOT NULL',
      );
      expect(binQb.where).toHaveBeenCalledWith('bin.gateway_id IS NOT NULL');
    });

    it('should return scoped stats for Owner', async () => {
      const gwQb = createMockQueryBuilder({
        getRawOne: jest
          .fn()
          .mockResolvedValueOnce({ count: '3' })
          .mockResolvedValueOnce({ count: '2' })
          .mockResolvedValueOnce({ count: '1' }),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(gwQb as any);

      const binQb = createMockQueryBuilder({
        getCount: jest.fn().mockResolvedValue(4),
      });
      binRepo.createQueryBuilder!.mockReturnValue(binQb as any);

      const stats = await service.getStats(mockOwnerUser);

      expect(stats).toEqual({
        total: 3,
        online: 2,
        offline: 1,
        totalConnectedBins: 4,
      });
      expect(gwQb.innerJoin).toHaveBeenCalledWith(
        'gateway.bins',
        'bin',
        'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
        { ownerId: mockOwnerUser.userId },
      );
      expect(binQb.andWhere).toHaveBeenCalledWith('bin.ownerId = :ownerId', {
        ownerId: mockOwnerUser.userId,
      });
    });
  });

  describe('findAll', () => {
    it('should search and filter gateways with connected bin counts for Super Admin', async () => {
      const recentDate = new Date();
      const mockGatewayWithBins = {
        ...mockGateway,
        lastSeenAt: recentDate,
        bins: [{ id: 'bin-1' } as SmartBin, { id: 'bin-2' } as SmartBin],
      };

      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([mockGatewayWithBins]),
      };
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll(
        { search: 'North', isOnline: true },
        mockAdminUser,
      );

      expect(result).toHaveLength(1);
      expect(result[0].connectedBinsCount).toBe(2);
      expect(result[0].isOnline).toBe(true);
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('gateway.bins', 'bin');
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(gateway.name ILIKE :search OR gateway.eui ILIKE :search OR gateway.locationName ILIKE :search)',
        { search: '%North%' },
      );
      expect(qb.andWhere).toHaveBeenCalledWith('gateway.isOnline = :isOnline', {
        isOnline: true,
      });
    });

    it('should derive isOnline as false when lastSeenAt exceeds timeout', async () => {
      const expiredDate = new Date(Date.now() - 20 * 60 * 1000); // 20 mins ago (> 15 mins default)
      const mockExpiredGateway = {
        ...mockGateway,
        isOnline: true,
        lastSeenAt: expiredDate,
        bins: [],
      };

      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([mockExpiredGateway]),
      };
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll({}, mockAdminUser);

      expect(result).toHaveLength(1);
      expect(result[0].isOnline).toBe(false);
    });

    it('should scope gateways and joined bins to Owner', async () => {
      const mockGatewayWithOwnerBins = {
        ...mockGateway,
        bins: [{ id: 'bin-1', ownerId: mockOwnerUser.userId } as SmartBin],
      };

      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([mockGatewayWithOwnerBins]),
      };
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll({}, mockOwnerUser);

      expect(result).toHaveLength(1);
      expect(result[0].connectedBinsCount).toBe(1);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.gateway_id = gateway.id AND sb.owner_id = :ownerId AND sb.deleted_at IS NULL)',
        { ownerId: mockOwnerUser.userId },
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'gateway.bins',
        'bin',
        'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
        { ownerId: mockOwnerUser.userId },
      );
    });
  });

  describe('findOne', () => {
    it('should return a gateway with all relations for Super Admin', async () => {
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(mockGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findOne('gw-uuid-1', mockAdminUser);

      expect(result).toEqual(mockGateway);
      expect(qb.where).toHaveBeenCalledWith('gateway.id = :id', {
        id: 'gw-uuid-1',
      });
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith('gateway.bins', 'bin');
    });

    it('should scope findOne to Owner and return gateway if owned bins exist', async () => {
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(mockGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findOne('gw-uuid-1', mockOwnerUser);

      expect(result).toEqual(mockGateway);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.gateway_id = gateway.id AND sb.owner_id = :ownerId AND sb.deleted_at IS NULL)',
        { ownerId: mockOwnerUser.userId },
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        'gateway.bins',
        'bin',
        'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
        { ownerId: mockOwnerUser.userId },
      );
    });

    it('should throw NotFoundException if gateway does not exist or has no bins for Owner', async () => {
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(null),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      await expect(
        service.findOne('invalid-id', mockOwnerUser),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('update', () => {
    it('should update gateway details', async () => {
      gatewayRepo.findOne!.mockResolvedValue({ ...mockGateway });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.update('gw-uuid-1', {
        name: 'Updated Name',
        description: 'New Description',
      });

      expect(result.name).toEqual('Updated Name');
      expect(result.description).toEqual('New Description');
    });

    it('should throw ConflictException if new EUI is already used by another gateway', async () => {
      gatewayRepo
        .findOne!.mockResolvedValueOnce({ ...mockGateway })
        .mockResolvedValueOnce({
          id: 'gw-uuid-2',
          eui: 'BB555A0000000002',
        });

      await expect(
        service.update('gw-uuid-1', { eui: 'BB555A0000000002' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw NotFoundException if gateway does not exist on update', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(
        service.update('invalid-id', { name: 'New Name' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should allow updating EUI if it matches the current gateway EUI', async () => {
      gatewayRepo
        .findOne!.mockResolvedValueOnce({ ...mockGateway })
        .mockResolvedValueOnce({ ...mockGateway });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.update('gw-uuid-1', {
        eui: 'AA555A0000000001',
      });

      expect(result.eui).toBe('AA555A0000000001');
    });

    it('should catch PostgreSQL 23505 unique constraint violation on update save and throw ConflictException', async () => {
      gatewayRepo
        .findOne!.mockResolvedValueOnce({ ...mockGateway })
        .mockResolvedValueOnce(null);
      const dbError = new Error(
        'duplicate key value violates unique constraint',
      ) as DbErrorWithCode;
      dbError.code = '23505';
      gatewayRepo.save!.mockRejectedValue(dbError);

      await expect(
        service.update('gw-uuid-1', { eui: 'BB555A0000000002' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should rethrow unexpected database errors during update', async () => {
      gatewayRepo
        .findOne!.mockResolvedValueOnce({ ...mockGateway })
        .mockResolvedValueOnce(null);
      gatewayRepo.save!.mockRejectedValue(new Error('Database timeout'));

      await expect(
        service.update('gw-uuid-1', { name: 'New Name' }),
      ).rejects.toThrow('Database timeout');
    });
  });

  describe('remove', () => {
    it('should unassign all bins and soft-delete the gateway atomically in a transaction', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);

      await service.remove('gw-uuid-1');

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockTransactionalEntityManager.update).toHaveBeenCalledWith(
        SmartBin,
        { gatewayId: 'gw-uuid-1' },
        { gatewayId: null, gateway: null },
      );
      expect(mockTransactionalEntityManager.softDelete).toHaveBeenCalledWith(
        Gateway,
        'gw-uuid-1',
      );
    });

    it('should throw NotFoundException if gateway not found during remove transaction', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(service.remove('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it('should propagate errors and abort transaction if softDelete fails', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      mockTransactionalEntityManager.softDelete.mockRejectedValue(
        new Error('Database error on softDelete'),
      );

      await expect(service.remove('gw-uuid-1')).rejects.toThrow(
        'Database error on softDelete',
      );
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });
  });

  describe('assignBins', () => {
    it('should assign bins to gateway atomically with row locking in a transaction', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findBy!.mockResolvedValue([
        { id: 'bin-1' } as SmartBin,
        { id: 'bin-2' } as SmartBin,
      ]);
      binRepo.update!.mockResolvedValue({
        raw: [],
        affected: 2,
        generatedMaps: [],
      });

      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(mockGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.assignBins('gw-uuid-1', ['bin-1', 'bin-2']);

      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(mockTransactionalEntityManager.findOne).toHaveBeenCalledWith(
        Gateway,
        {
          where: { id: 'gw-uuid-1' },
          lock: { mode: 'pessimistic_write' },
        },
      );
      expect(mockTransactionalEntityManager.findBy).toHaveBeenCalledWith(
        SmartBin,
        { id: In(['bin-1', 'bin-2']) },
      );
      expect(mockTransactionalEntityManager.update).toHaveBeenCalledWith(
        SmartBin,
        { id: In(['bin-1', 'bin-2']) },
        { gatewayId: 'gw-uuid-1' },
      );
      expect(result).toEqual(mockGateway);
    });

    it('should throw NotFoundException if gateway does not exist', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(service.assignBins('invalid-id', ['bin-1'])).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if binIds is empty', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);

      await expect(service.assignBins('gw-uuid-1', [])).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw NotFoundException if some bins do not exist', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findBy!.mockResolvedValue([{ id: 'bin-1' } as SmartBin]);

      await expect(
        service.assignBins('gw-uuid-1', ['bin-1', 'bin-nonexistent']),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if any bin is already assigned to a different gateway', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findBy!.mockResolvedValue([
        {
          id: 'bin-1',
          name: 'Bin 1',
          gatewayId: 'other-gw-uuid',
        } as SmartBin,
      ]);

      await expect(service.assignBins('gw-uuid-1', ['bin-1'])).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should allow assigning bins if they have no gateway or already belong to this gateway', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findBy!.mockResolvedValue([
        { id: 'bin-1', name: 'Bin 1', gatewayId: null } as SmartBin,
        { id: 'bin-2', name: 'Bin 2', gatewayId: 'gw-uuid-1' } as SmartBin,
      ]);
      binRepo.update!.mockResolvedValue({
        raw: [],
        affected: 2,
        generatedMaps: [],
      });

      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(mockGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.assignBins('gw-uuid-1', ['bin-1', 'bin-2']);
      expect(result).toEqual(mockGateway);
    });

    it('should allow SUB_ADMIN to assign bins within their district', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Daun Penh',
      });
      binRepo.findBy!.mockResolvedValue([
        {
          id: 'bin-1',
          name: 'Bin 1',
          gatewayId: null,
          district: 'Daun Penh',
        } as SmartBin,
      ]);
      binRepo.update!.mockResolvedValue({
        raw: [],
        affected: 1,
        generatedMaps: [],
      });
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(mockGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.assignBins('gw-uuid-1', ['bin-1'], subAdmin);
      expect(result).toEqual(mockGateway);
    });

    it('should throw ForbiddenException if SUB_ADMIN attempts to assign bins outside their district', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Daun Penh',
      });
      binRepo.findBy!.mockResolvedValue([
        {
          id: 'bin-1',
          name: 'Bin 1',
          gatewayId: null,
          district: 'Chamkar Mon',
        } as SmartBin,
      ]);

      await expect(
        service.assignBins('gw-uuid-1', ['bin-1'], subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('unassignBin', () => {
    it('should unassign bin from gateway', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findOne!.mockResolvedValue({
        id: 'bin-1',
        name: 'Bin 1',
        gatewayId: 'gw-uuid-1',
      });
      binRepo.update!.mockResolvedValue({
        raw: [],
        affected: 1,
        generatedMaps: [],
      });

      const result = await service.unassignBin('gw-uuid-1', 'bin-1');

      expect(binRepo.update).toHaveBeenCalledWith(
        { id: 'bin-1' },
        { gatewayId: null },
      );
      expect(result.message).toContain('successfully unassigned');
    });

    it('should allow SUB_ADMIN to unassign bin within their district', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Daun Penh',
      });
      binRepo.findOne!.mockResolvedValue({
        id: 'bin-1',
        name: 'Bin 1',
        gatewayId: 'gw-uuid-1',
        district: 'Daun Penh',
      });
      binRepo.update!.mockResolvedValue({
        raw: [],
        affected: 1,
        generatedMaps: [],
      });

      const result = await service.unassignBin('gw-uuid-1', 'bin-1', subAdmin);
      expect(result.message).toContain('successfully unassigned');
    });

    it('should throw ForbiddenException if SUB_ADMIN unassigns bin on gateway outside district', async () => {
      const subAdmin = {
        userId: 'sub-1',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Chamkar Mon',
      });

      await expect(
        service.unassignBin('gw-uuid-1', 'bin-1', subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if gateway does not exist', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(
        service.unassignBin('invalid-gw-id', 'bin-1'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw NotFoundException if bin does not exist', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findOne!.mockResolvedValue(null);

      await expect(
        service.unassignBin('gw-uuid-1', 'invalid-bin-id'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if bin is not assigned to this gateway', async () => {
      gatewayRepo.findOne!.mockResolvedValue(mockGateway);
      binRepo.findOne!.mockResolvedValue({
        id: 'bin-1',
        gatewayId: 'other-gw-uuid',
      });

      await expect(service.unassignBin('gw-uuid-1', 'bin-1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('recordHeartbeat', () => {
    it('should update isOnline and lastSeenAt timestamp by ID', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: false,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.recordHeartbeat(
        '11111111-1111-1111-1111-111111111111',
        { firmwareVersion: 'v2.0' },
        'id',
      );

      expect(result.isOnline).toBe(true);
      expect(result.lastSeenAt).toBeInstanceOf(Date);
      expect(gatewayRepo.findOne).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
      });
    });

    it('should find by EUI if lookupType is eui', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: false,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.recordHeartbeat(
        'AA555A0000000001',
        undefined,
        'eui',
      );

      expect(result.isOnline).toBe(true);
      expect(gatewayRepo.findOne).toHaveBeenCalledWith({
        where: { eui: 'AA555A0000000001' },
      });
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should throw NotFoundException if ID lookup fails and NOT fall through to dto.eui', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(
        service.recordHeartbeat(
          '11111111-1111-1111-1111-111111111111',
          { eui: 'AA555A0000000001' },
          'id',
        ),
      ).rejects.toThrow(NotFoundException);

      expect(gatewayRepo.findOne).toHaveBeenCalledTimes(1);
      expect(gatewayRepo.findOne).toHaveBeenCalledWith({
        where: { id: '11111111-1111-1111-1111-111111111111' },
      });
    });

    it('should throw BadRequestException if lookup by ID finds gateway but dto.eui does not match', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        id: '11111111-1111-1111-1111-111111111111',
        eui: 'AA555A0000000001',
      });

      await expect(
        service.recordHeartbeat(
          '11111111-1111-1111-1111-111111111111',
          { eui: 'DIFFERENT_EUI_9999' },
          'id',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should succeed when lookup by ID finds gateway and dto.eui matches', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        id: '11111111-1111-1111-1111-111111111111',
        eui: 'AA555A0000000001',
        isOnline: false,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.recordHeartbeat(
        '11111111-1111-1111-1111-111111111111',
        { eui: 'aa555a0000000001' },
        'id',
      );

      expect(result.isOnline).toBe(true);
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should throw NotFoundException if gateway is not found by EUI', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(
        service.recordHeartbeat('NONEXISTENT_EUI', undefined, 'eui'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if EUI is empty during EUI lookup', async () => {
      await expect(service.recordHeartbeat('', {}, 'eui')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should trigger handleGatewayStatusChange when gateway transitions from offline to online via heartbeat', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: false,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      await service.recordHeartbeat(
        '11111111-1111-1111-1111-111111111111',
        undefined,
        'id',
      );

      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'gw-uuid-1' }),
        true,
      );
    });

    it('should not trigger handleGatewayStatusChange when gateway was already online', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: true,
        lastSeenAt: new Date(),
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      await service.recordHeartbeat(
        '11111111-1111-1111-1111-111111111111',
        undefined,
        'id',
      );

      expect(
        mockAlertsService.handleGatewayStatusChange,
      ).not.toHaveBeenCalled();
    });
  });

  describe('updateStatus', () => {
    it('should manually update gateway status to offline', async () => {
      gatewayRepo.findOne!.mockResolvedValue({ ...mockGateway });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.updateStatus('gw-uuid-1', false);

      expect(result.isOnline).toBe(false);
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should call handleGatewayStatusChange and emit gateway:updated when status changes to offline', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: true,
        district: 'Daun Penh',
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.updateStatus('gw-uuid-1', false);

      expect(result.isOnline).toBe(false);
      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'gw-uuid-1' }),
        false,
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({ gatewayId: 'gw-uuid-1', isOnline: false }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Daun Penh',
        'gateway:updated',
        expect.objectContaining({ gatewayId: 'gw-uuid-1', isOnline: false }),
      );
    });

    it('should not call handleGatewayStatusChange or emit websocket if status did not change', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: true,
        lastSeenAt: new Date(),
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      await service.updateStatus('gw-uuid-1', true);

      expect(
        mockAlertsService.handleGatewayStatusChange,
      ).not.toHaveBeenCalled();
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
    });

    it('should manually update gateway status to online and update lastSeenAt', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        isOnline: false,
        lastSeenAt: null,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.updateStatus('gw-uuid-1', true);

      expect(result.isOnline).toBe(true);
      expect(result.lastSeenAt).toBeInstanceOf(Date);
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should throw NotFoundException if gateway does not exist', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);

      await expect(service.updateStatus('invalid-id', true)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should allow SUB_ADMIN to update status of gateway in their assigned district', async () => {
      const subAdminUser: RequestUser = {
        userId: 'sub-admin-1',
        email: 'subadmin@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Daun Penh',
        isOnline: false,
        lastSeenAt: null,
      });
      gatewayRepo.save!.mockImplementation((gw) =>
        Promise.resolve(gw as Gateway),
      );

      const result = await service.updateStatus(
        'gw-uuid-1',
        true,
        subAdminUser,
      );

      expect(result.isOnline).toBe(true);
      expect(result.lastSeenAt).toBeInstanceOf(Date);
      expect(gatewayRepo.save).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if SUB_ADMIN attempts to update status of gateway outside their district', async () => {
      const subAdminUser: RequestUser = {
        userId: 'sub-admin-1',
        email: 'subadmin@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        district: 'Chamkar Mon',
        locationName: 'Chamkar Mon Market',
      });

      await expect(
        service.updateStatus('gw-uuid-1', true, subAdminUser),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('checkOfflineGateways', () => {
    it('should perform conditional UPDATE WHERE is_online = true and only alert for returned rows', async () => {
      const timedOutGw = {
        ...mockGateway,
        id: 'gw-timed-out',
        name: 'Timed Out GW',
        eui: 'AA555A0000000099',
        is_online: false,
        last_seen_at: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago
        district: 'Daun Penh',
      };

      const qb = createMockQueryBuilder({
        execute: jest.fn().mockResolvedValue({
          affected: 1,
          raw: [timedOutGw],
        }),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(qb as any);

      const result = await service.checkOfflineGateways();

      expect(result).toHaveLength(1);
      expect(result[0].isOnline).toBe(false);
      expect(qb.update).toHaveBeenCalledWith(Gateway);
      expect(qb.set).toHaveBeenCalledWith({ isOnline: false });
      expect(qb.where).toHaveBeenCalledWith('is_online = :isOnline', {
        isOnline: true,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('deleted_at IS NULL');
      expect(qb.returning).toHaveBeenCalledWith('*');
      expect(qb.execute).toHaveBeenCalled();
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({ gatewayId: 'gw-timed-out', isOnline: false }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Daun Penh',
        'gateway:updated',
        expect.objectContaining({ gatewayId: 'gw-timed-out', isOnline: false }),
      );
      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'gw-timed-out' }),
        false,
      );
    });

    it('should exclude soft-deleted gateways (deleted_at IS NULL) and not alert if an online gateway was deleted', async () => {
      // Regression test: A gateway was online when soft-deleted.
      // In the database, is_online remains true on the row, but deleted_at is set.
      // checkOfflineGateways must filter out deleted gateways via 'deleted_at IS NULL',
      // preventing the scanner from marking it offline, broadcasting websocket updates, or raising false alerts.
      const onlineGateway = {
        ...mockGateway,
        id: 'gw-online-deleted',
        name: 'Online GW Soft Deleted',
        isOnline: true,
        deletedAt: null,
      };

      gatewayRepo.findOne!.mockResolvedValue(onlineGateway);
      await service.remove('gw-online-deleted');

      // The gateway is now soft deleted in DB (deleted_at IS NOT NULL).
      // When checkOfflineGateways runs, the query builder ensures deleted_at IS NULL predicate is present,
      // so the soft-deleted gateway is excluded by the database update.
      const qb = createMockQueryBuilder({
        execute: jest.fn().mockResolvedValue({ affected: 0, raw: [] }),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(qb as any);

      const result = await service.checkOfflineGateways();

      expect(result).toEqual([]);
      expect(qb.where).toHaveBeenCalledWith('is_online = :isOnline', {
        isOnline: true,
      });
      expect(qb.andWhere).toHaveBeenCalledWith('deleted_at IS NULL');
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
      expect(mockWebsocketService.emitToDistrict).not.toHaveBeenCalled();
      expect(
        mockAlertsService.handleGatewayStatusChange,
      ).not.toHaveBeenCalled();
    });

    it('should return empty array if no gateways timed out', async () => {
      const qb = createMockQueryBuilder({
        execute: jest.fn().mockResolvedValue({ affected: 0, raw: [] }),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(qb as any);

      const result = await service.checkOfflineGateways();

      expect(result).toEqual([]);
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
      expect(
        mockAlertsService.handleGatewayStatusChange,
      ).not.toHaveBeenCalled();
    });

    it('should not emit alerts or websocket events if concurrent scan already updated gateways', async () => {
      // Simulate concurrent scan: Another instance updated the gateway just before this instance,
      // so WHERE is_online = true matched 0 rows.
      const qb = createMockQueryBuilder({
        execute: jest.fn().mockResolvedValue({ affected: 0, raw: [] }),
      });
      gatewayRepo.createQueryBuilder!.mockReturnValue(qb as any);

      const result = await service.checkOfflineGateways();

      expect(result).toEqual([]);
      expect(
        mockAlertsService.handleGatewayStatusChange,
      ).not.toHaveBeenCalled();
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
    });
  });

  describe('safeCheckOfflineGateways', () => {
    it('should catch database errors and not throw unhandled rejection', async () => {
      jest
        .spyOn(service, 'checkOfflineGateways')
        .mockRejectedValueOnce(new Error('Connection terminated'));
      const loggerErrorSpy = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation();

      await expect(service.safeCheckOfflineGateways()).resolves.toBeUndefined();
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'Periodic gateway offline check failed: Connection terminated',
        ),
        expect.anything(),
      );
    });

    it('should prevent overlapping executions with reentrancy guard', async () => {
      let resolveFirstScan: () => void;
      const firstScanPromise = new Promise<Gateway[]>((resolve) => {
        resolveFirstScan = () => resolve([]);
      });

      jest
        .spyOn(service, 'checkOfflineGateways')
        .mockImplementationOnce(() => firstScanPromise);
      const loggerDebugSpy = jest
        .spyOn((service as any).logger, 'debug')
        .mockImplementation();

      const run1 = service.safeCheckOfflineGateways();
      const run2 = service.safeCheckOfflineGateways();

      await run2;
      expect(loggerDebugSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'Skipping periodic gateway offline check: previous scan still in progress',
        ),
      );

      resolveFirstScan!();
      await run1;
    });
  });

  describe('isGatewayOnline & heartbeat expiration', () => {
    it('should default to 15 minutes (900,000 ms) heartbeat timeout matching ChirpStack sync', () => {
      expect(service.getHeartbeatTimeoutMs()).toBe(15 * 60 * 1000);
    });

    it('should return true if gateway isOnline is true and lastSeenAt is within 15 minutes (e.g. 10 mins ago)', () => {
      const recentGateway: Gateway = {
        ...mockGateway,
        isOnline: true,
        lastSeenAt: new Date(Date.now() - 10 * 60 * 1000), // 10 minutes ago is within 15 mins
      };
      expect(service.isGatewayOnline(recentGateway)).toBe(true);
    });

    it('should return false if gateway isOnline is true but lastSeenAt is older than timeout (e.g. 20 mins ago)', () => {
      const expiredGateway: Gateway = {
        ...mockGateway,
        isOnline: true,
        lastSeenAt: new Date(Date.now() - 20 * 60 * 1000), // 20 minutes ago (> 15 minutes default)
      };
      expect(service.isGatewayOnline(expiredGateway)).toBe(false);
    });

    it('should return false if lastSeenAt is null or undefined', () => {
      const gatewayWithoutLastSeen: Gateway = {
        ...mockGateway,
        isOnline: true,
        lastSeenAt: null,
      };
      expect(service.isGatewayOnline(gatewayWithoutLastSeen)).toBe(false);
    });

    it('should return false if isOnline is false even if lastSeenAt is recent', () => {
      const offlineGateway: Gateway = {
        ...mockGateway,
        isOnline: false,
        lastSeenAt: new Date(),
      };
      expect(service.isGatewayOnline(offlineGateway)).toBe(false);
    });

    it('should derive isOnline as false in findOne when lastSeenAt is expired', async () => {
      const expiredGateway: Gateway = {
        ...mockGateway,
        isOnline: true,
        lastSeenAt: new Date(Date.now() - 20 * 60 * 1000), // 20 minutes ago
      };

      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(expiredGateway),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findOne('gw-uuid-1', mockAdminUser);

      expect(result.isOnline).toBe(false);
    });
  });

  describe('District RBAC & Jurisdiction for SUB_ADMIN and TECHNICIAN', () => {
    const subAdminUser = {
      userId: 'sub-admin-1',
      email: 'subadmin@phnompenh.gov',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };

    const technicianUser = {
      userId: 'tech-1',
      email: 'tech@phnompenh.gov',
      role: UserRole.TECHNICIAN,
      district: 'Daun Penh',
    };

    it('should allow SUB_ADMIN to create gateway in their assigned district', async () => {
      gatewayRepo.findOne!.mockResolvedValue(null);
      gatewayRepo.create!.mockReturnValue({
        id: 'gw-new',
        district: 'Daun Penh',
        locationName: 'Daun Penh · Central Station',
      });
      gatewayRepo.save!.mockResolvedValue({
        id: 'gw-new',
        district: 'Daun Penh',
        locationName: 'Daun Penh · Central Station',
        isOnline: false,
      });

      const result = await service.create(
        {
          name: 'Daun Penh GW',
          eui: 'GW-EUI-DP-1',
          district: 'Daun Penh',
          locationName: 'Daun Penh · Central Station',
        },
        subAdminUser,
      );

      expect(result).toBeDefined();
    });

    it('should reject SUB_ADMIN attempting to create gateway in another district with 403 Forbidden', async () => {
      await expect(async () => {
        await service.create(
          {
            name: 'Toul Kork GW',
            eui: 'GW-EUI-TK-1',
            district: 'Toul Kork',
            locationName: 'Toul Kork Antenna Tower',
          },
          subAdminUser,
        );
      }).rejects.toThrow(ForbiddenException);
    });

    it('should reject SUB_ADMIN attempting to restore a soft-deleted gateway from another district with 403 Forbidden', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        ...mockGateway,
        id: 'gw-tk-deleted',
        eui: 'GW-EUI-SHARED-1',
        district: 'Toul Kork',
        locationName: 'Toul Kork Station',
        deletedAt: new Date(),
      });

      await expect(async () => {
        await service.create(
          {
            name: 'Daun Penh Hijacked GW',
            eui: 'GW-EUI-SHARED-1',
            district: 'Daun Penh',
            locationName: 'Daun Penh Central',
          },
          subAdminUser,
        );
      }).rejects.toThrow(ForbiddenException);
    });

    it('should allow SUB_ADMIN to restore a soft-deleted gateway within their assigned district', async () => {
      const softDeletedGateway = {
        ...mockGateway,
        id: 'gw-dp-deleted',
        eui: 'GW-EUI-DP-1',
        district: 'Daun Penh',
        locationName: 'Daun Penh Central',
        deletedAt: new Date(),
      };
      gatewayRepo.findOne!.mockResolvedValue(softDeletedGateway);
      mockTransactionalEntityManager.restore.mockResolvedValue({
        raw: [],
        affected: 1,
      });
      mockTransactionalEntityManager.save.mockImplementation(
        (_entityClass, entity) =>
          Promise.resolve({
            ...entity,
            name: 'Restored DP Gateway',
            deletedAt: null,
          }),
      );

      const result = await service.create(
        {
          name: 'Restored DP Gateway',
          eui: 'GW-EUI-DP-1',
          district: 'Daun Penh',
          locationName: 'Daun Penh Central',
        },
        subAdminUser,
      );

      expect(result).toBeDefined();
      expect(result.name).toBe('Restored DP Gateway');
      expect(mockTransactionalEntityManager.restore).toHaveBeenCalledWith(
        Gateway,
        softDeletedGateway.id,
      );
    });

    it('should reject SUB_ADMIN attempting to update gateway outside their district with 403 Forbidden', async () => {
      gatewayRepo.findOne!.mockResolvedValue({
        id: 'gw-tk',
        district: 'Toul Kork',
        locationName: 'Toul Kork Antenna Tower',
      });

      await expect(async () => {
        await service.update(
          'gw-tk',
          { name: 'Illegal GW Update' },
          subAdminUser,
        );
      }).rejects.toThrow(ForbiddenException);
    });

    it('should allow TECHNICIAN to view all gateways across districts', async () => {
      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          { id: 'gw-1', district: 'Daun Penh', bins: [] },
          { id: 'gw-2', district: 'Chamkar Mon', bins: [] },
        ]),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll({}, technicianUser);
      expect(result).toHaveLength(2);
      expect(qb.andWhere).not.toHaveBeenCalledWith(
        expect.stringContaining('sb.owner_id = :ownerId'),
        expect.anything(),
      );
    });

    it('should filter gateways and connected bins by district for SUB_ADMIN in findAll', async () => {
      const qb = createMockQueryBuilder({
        getMany: jest
          .fn()
          .mockResolvedValue([{ id: 'gw-1', district: 'Daun Penh', bins: [] }]),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findAll({}, subAdminUser);
      expect(result).toHaveLength(1);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(gateway.district)) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should fail closed in findAll if SUB_ADMIN has no assigned district', async () => {
      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const noDistrictSubAdmin = {
        userId: 'sub-no-dist',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: null,
      };

      const result = await service.findAll({}, noDistrictSubAdmin);
      expect(result).toHaveLength(0);
      expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
    });

    it('should filter gateway statistics by district for SUB_ADMIN in getStats', async () => {
      const gatewayQb = createMockQueryBuilder({
        getCount: jest.fn().mockResolvedValue(5),
      });
      const binQb = createMockQueryBuilder({
        getCount: jest.fn().mockResolvedValue(12),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(gatewayQb);
      (binRepo.createQueryBuilder as jest.Mock).mockReturnValue(binQb);

      const stats = await service.getStats(subAdminUser);
      expect(stats.total).toBe(5);
      expect(stats.online).toBe(5);
      expect(stats.offline).toBe(0);
      expect(stats.totalConnectedBins).toBe(12);
      expect(gatewayQb.where).toHaveBeenCalledWith(
        'LOWER(TRIM(gateway.district)) IN (:...dist)',
        { dist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should fail closed with all 0s in getStats if SUB_ADMIN has no assigned district', async () => {
      const noDistrictSubAdmin = {
        userId: 'sub-no-dist',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: null,
      };

      const stats = await service.getStats(noDistrictSubAdmin);
      expect(stats).toEqual({
        total: 0,
        online: 0,
        offline: 0,
        totalConnectedBins: 0,
      });
    });

    it('should allow SUB_ADMIN to retrieve single gateway in their district in findOne', async () => {
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue({
          id: 'gw-dp',
          name: 'Daun Penh GW',
          district: 'Daun Penh',
          isOnline: true,
          lastSeenAt: new Date(),
        }),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      const result = await service.findOne('gw-dp', subAdminUser);
      expect(result).toBeDefined();
      expect(result.id).toBe('gw-dp');
      expect(qb.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(gateway.district)) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should throw NotFoundException if SUB_ADMIN attempts to retrieve gateway outside their district in findOne', async () => {
      const qb = createMockQueryBuilder({
        getOne: jest.fn().mockResolvedValue(null),
      });
      (gatewayRepo.createQueryBuilder as jest.Mock).mockReturnValue(qb);

      await expect(service.findOne('gw-outside', subAdminUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
