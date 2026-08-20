import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { CollectorsService } from './collectors.service';
import { User, UserRole } from '../users/entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { CollectionLog } from './entities/collection_log.entity';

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
      email: 'collector@test.com',
      password: 'password123',
      phone: '1234567890',
    };

    it('should create collector successfully', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      mockUserRepo.create.mockReturnValue({
        id: 'c1',
        ...dto,
        role: UserRole.COLLECTOR,
        passwordHash: 'hash',
      });
      mockUserRepo.save.mockResolvedValue({
        id: 'c1',
        ...dto,
        role: UserRole.COLLECTOR,
        passwordHash: 'hash',
      });

      const res = await service.createCollector(dto);
      expect(res).toHaveProperty('id', 'c1');
      expect((res as any).passwordHash).toBeUndefined();
    });

    it('should throw ConflictException if email exists', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'existing' });
      await expect(service.createCollector(dto)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('findAllCollectors', () => {
    it('should return list of collectors with filters', async () => {
      mockUserQueryBuilder.getMany.mockResolvedValue([
        { id: 'c1', role: UserRole.COLLECTOR },
      ]);
      const res = await service.findAllCollectors('search', true);
      expect(res).toEqual([{ id: 'c1', role: UserRole.COLLECTOR }]);
    });
  });

  describe('findCollectorById', () => {
    it('should return collector if found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'c1',
        role: UserRole.COLLECTOR,
      });
      const res = await service.findCollectorById('c1');
      expect(res).toEqual({ id: 'c1', role: UserRole.COLLECTOR });
    });

    it('should throw NotFoundException if not found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.findCollectorById('c1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateCollector', () => {
    it('should update collector successfully', async () => {
      const collector = {
        id: 'c1',
        email: 'old@test.com',
        role: UserRole.COLLECTOR,
      };
      jest
        .spyOn(service, 'findCollectorById')
        .mockResolvedValueOnce(collector as any);
      mockUserRepo.findOne.mockResolvedValueOnce(null); // email check
      mockUserRepo.save.mockResolvedValueOnce({
        ...collector,
        name: 'Updated',
      });

      const res = await service.updateCollector('c1', {
        name: 'Updated',
        email: 'new@test.com',
      });
      expect(res).toHaveProperty('name', 'Updated');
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
    it('should delete collector', async () => {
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
  });

  describe('createCollectionLog', () => {
    const dto = {
      binId: 'bin-1',
      fillLevelBefore: 85,
      paidAmount: 50,
      idempotencyKey: 'key-123',
    };

    it('should create log and reset bin status in transaction', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-1',
      });

      const mockTx = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'bs-1',
            fillLevelPct: 85,
            status: BinStatusEnum.FULL,
          }) // BinStatus
          .mockResolvedValueOnce(null), // idempotency check
        create: jest.fn().mockReturnValue({ id: 'log-1', ...dto }),
        save: jest.fn().mockImplementation((entity) => Promise.resolve(entity)),
        update: jest.fn().mockResolvedValue(true),
      };

      mockDataSource.transaction.mockImplementation(async (cb) => cb(mockTx));

      const res = await service.createCollectionLog('collector-1', dto);
      expect(res).toBeDefined();
      expect(mockTx.update).toHaveBeenCalled();
    });

    it('should return existing log if idempotencyKey matches', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'owner-1',
      });

      const mockTx = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce({ id: 'bs-1', fillLevelPct: 85 })
          .mockResolvedValueOnce({
            id: 'existing-log',
            idempotencyKey: 'key-123',
          }),
      };

      mockDataSource.transaction.mockImplementation(async (cb) => cb(mockTx));

      const res = await service.createCollectionLog('collector-1', dto);
      expect(res).toEqual({ id: 'existing-log', idempotencyKey: 'key-123' });
    });

    it('should throw NotFoundException if bin does not exist', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.createCollectionLog('c1', dto)).rejects.toThrow(
        NotFoundException,
      );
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
    });
  });
});
