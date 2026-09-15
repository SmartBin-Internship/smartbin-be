import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { NotFoundException } from '@nestjs/common';
import { SensorReadingsService } from './sensor-readings.service';
import { SensorReading } from './entities/sensor-reading.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserRole } from '../users/entities/user.entity';
import { BinsService, RequestUser } from '../bins/bins.service';

jest.mock('../../common/utils/district-jurisdiction.util', () => ({
  buildDistrictWhereClause: jest.fn(),
  isMatchingDistrict: jest.fn(),
}));

import {
  buildDistrictWhereClause,
  isMatchingDistrict,
} from '../../common/utils/district-jurisdiction.util';

describe('SensorReadingsService', () => {
  let service: SensorReadingsService;

  const mockQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getManyAndCount: jest.fn(),
  };

  const mockReadingRepo = {
    createQueryBuilder: jest.fn().mockReturnValue(mockQueryBuilder),
    findOne: jest.fn(),
    find: jest.fn(),
  };

  const mockBinRepo = {
    findOne: jest.fn(),
  };

  const mockBinsService = {
    simulateSensorReading: jest.fn(),
    findOneForUser: jest.fn(),
  };

  const ownerUser: RequestUser = {
    userId: 'owner-1',
    email: 'owner@test.com',
    role: UserRole.OWNER,
  };

  const superAdminUser: RequestUser = {
    userId: 'super-1',
    email: 'super@test.com',
    role: UserRole.SUPER_ADMIN,
  };

  const subAdminUser: RequestUser = {
    userId: 'sub-1',
    email: 'sub@test.com',
    role: UserRole.SUB_ADMIN,
    district: 'Daun Penh',
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    // Restore chainable query builder methods
    mockReadingRepo.createQueryBuilder.mockReturnValue(mockQueryBuilder);
    mockQueryBuilder.leftJoinAndSelect.mockReturnThis();
    mockQueryBuilder.orderBy.mockReturnThis();
    mockQueryBuilder.skip.mockReturnThis();
    mockQueryBuilder.take.mockReturnThis();
    mockQueryBuilder.andWhere.mockReturnThis();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SensorReadingsService,
        {
          provide: getRepositoryToken(SensorReading),
          useValue: mockReadingRepo,
        },
        {
          provide: getRepositoryToken(SmartBin),
          useValue: mockBinRepo,
        },
        {
          provide: BinsService,
          useValue: mockBinsService,
        },
      ],
    }).compile();

    service = module.get<SensorReadingsService>(SensorReadingsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ---------------------------------------------------------------------------
  // create()
  // ---------------------------------------------------------------------------
  describe('create', () => {
    const dto = {
      binId: 'bin-1',
      fillLevelPct: 75,
      batteryPct: 90,
      rssi: -60,
      snr: 10,
    };

    it('should delegate to binsService.simulateSensorReading with correct args', async () => {
      const updatedBin = {
        id: 'bin-1',
        fillLevelPct: 75,
      } as unknown as SmartBin;
      mockBinsService.simulateSensorReading.mockResolvedValue(updatedBin);

      const result = await service.create(dto, ownerUser);

      expect(mockBinsService.simulateSensorReading).toHaveBeenCalledWith(
        'bin-1',
        ownerUser,
        75,
        90,
        -60,
        10,
      );
      expect(result).toBe(updatedBin);
    });

    it('should pass through undefined optional fields', async () => {
      const minimalDto = { binId: 'bin-1', fillLevelPct: 50 };
      mockBinsService.simulateSensorReading.mockResolvedValue({
        id: 'bin-1',
      });

      await service.create(minimalDto, superAdminUser);

      expect(mockBinsService.simulateSensorReading).toHaveBeenCalledWith(
        'bin-1',
        superAdminUser,
        50,
        undefined,
        undefined,
        undefined,
      );
    });

    it('should propagate NotFoundException from binsService', async () => {
      mockBinsService.simulateSensorReading.mockRejectedValue(
        new NotFoundException('Bin not found'),
      );

      await expect(service.create(dto, ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // findAll()
  // ---------------------------------------------------------------------------
  describe('findAll', () => {
    it('should return paginated readings with defaults (page=1, limit=50)', async () => {
      const readings = [{ id: 'r1' }, { id: 'r2' }];
      mockQueryBuilder.getManyAndCount.mockResolvedValue([readings, 2]);

      const result = await service.findAll({}, superAdminUser);

      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(0);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(50);
      expect(result).toEqual({
        data: readings,
        meta: { total: 2, page: 1, limit: 50, totalPages: 1 },
      });
    });

    it('should calculate skip/take correctly for page 3, limit 20', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 100]);

      const result = await service.findAll(
        { page: 3, limit: 20 },
        superAdminUser,
      );

      expect(mockQueryBuilder.skip).toHaveBeenCalledWith(40);
      expect(mockQueryBuilder.take).toHaveBeenCalledWith(20);
      expect(result.meta.totalPages).toBe(5);
    });

    it('should always order by recordedAt DESC', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, superAdminUser);

      expect(mockQueryBuilder.orderBy).toHaveBeenCalledWith(
        'r.recordedAt',
        'DESC',
      );
    });

    it('should filter by ownerId when user is OWNER', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, ownerUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        { ownerId: 'owner-1' },
      );
    });

    it('should NOT apply ownerId filter for SUPER_ADMIN', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, superAdminUser);

      expect(mockQueryBuilder.andWhere).not.toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        expect.anything(),
      );
    });

    it('should apply district clause for SUB_ADMIN', async () => {
      (buildDistrictWhereClause as jest.Mock).mockReturnValue({
        sql: 'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
        params: { subAdminDist: ['daun penh'] },
      });
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({}, subAdminUser);

      expect(buildDistrictWhereClause).toHaveBeenCalledWith(
        'bin.district',
        'subAdminDist',
        'Daun Penh',
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
        { subAdminDist: ['daun penh'] },
      );
    });

    it('should apply 1 = 0 for SUB_ADMIN with no district', async () => {
      (buildDistrictWhereClause as jest.Mock).mockReturnValue(null);
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      const noDistrictSubAdmin = { ...subAdminUser, district: null };
      await service.findAll({}, noDistrictSubAdmin);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith('1 = 0');
    });

    it('should filter by binId for Super Admin without bin lookup', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'Daun Penh',
        ownerId: 'someone',
      });
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ binId: 'bin-1' }, superAdminUser);

      expect(mockBinRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'bin-1' },
      });
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.binId = :binId',
        { binId: 'bin-1' },
      );
    });

    it('should allow owner to query their own bin', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-1',
      });
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ binId: 'bin-1' }, ownerUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.binId = :binId',
        { binId: 'bin-1' },
      );
    });

    it('should throw NotFoundException if owner queries a non-existent bin', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findAll({ binId: 'ghost-bin' }, ownerUser),
      ).rejects.toThrow(NotFoundException);
    });

    it("should throw NotFoundException if owner queries another owner's bin", async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'other-owner',
      });

      await expect(
        service.findAll({ binId: 'bin-1' }, ownerUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should allow Sub-Admin to query an in-district bin', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'Daun Penh',
        locationName: 'Central Market',
      });
      (isMatchingDistrict as jest.Mock).mockReturnValue(true);
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ binId: 'bin-1' }, subAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.binId = :binId',
        { binId: 'bin-1' },
      );
    });

    it('should throw NotFoundException if Sub-Admin queries out-of-district bin', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'Chamkar Mon',
        locationName: 'BKK',
      });
      (isMatchingDistrict as jest.Mock).mockReturnValue(false);

      await expect(
        service.findAll({ binId: 'bin-1' }, subAdminUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should apply from date filter', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      const from = '2026-01-01T00:00:00.000Z';

      await service.findAll({ from }, superAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.recordedAt >= :from',
        { from: new Date(from) },
      );
    });

    it('should apply to date filter', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      const to = '2026-12-31T23:59:59.000Z';

      await service.findAll({ to }, superAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.recordedAt <= :to',
        { to: new Date(to) },
      );
    });

    it('should apply both from and to filters together', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);
      const from = '2026-01-01T00:00:00.000Z';
      const to = '2026-06-30T23:59:59.000Z';

      await service.findAll({ from, to }, superAdminUser);

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.recordedAt >= :from',
        { from: new Date(from) },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.recordedAt <= :to',
        { to: new Date(to) },
      );
    });

    it('should default totalPages to 1 when total is 0', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      const result = await service.findAll({}, superAdminUser);

      expect(result.meta.totalPages).toBe(1);
    });

    it('should compute totalPages correctly with remainder', async () => {
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 101]);

      const result = await service.findAll(
        { page: 1, limit: 50 },
        superAdminUser,
      );

      expect(result.meta.totalPages).toBe(3);
    });

    it('should combine ownerId + binId + date filters', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-1',
      });
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll(
        { binId: 'bin-1', from: '2026-01-01T00:00:00.000Z' },
        ownerUser,
      );

      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        { ownerId: 'owner-1' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.binId = :binId',
        { binId: 'bin-1' },
      );
      expect(mockQueryBuilder.andWhere).toHaveBeenCalledWith(
        'r.recordedAt >= :from',
        { from: expect.any(Date) },
      );
    });
  });

  // ---------------------------------------------------------------------------
  // findOne()
  // ---------------------------------------------------------------------------
  describe('findOne', () => {
    it('should return reading for Super Admin', async () => {
      const reading = {
        id: 'r1',
        binId: 'bin-1',
        bin: { id: 'bin-1', ownerId: 'owner-1', district: 'Daun Penh' },
      };
      mockReadingRepo.findOne.mockResolvedValue(reading);

      const result = await service.findOne('r1', superAdminUser);

      expect(mockReadingRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'r1' },
        relations: { bin: true },
      });
      expect(result).toBe(reading);
    });

    it('should return reading for the owning Owner', async () => {
      const reading = {
        id: 'r1',
        binId: 'bin-1',
        bin: { id: 'bin-1', ownerId: 'owner-1' },
      };
      mockReadingRepo.findOne.mockResolvedValue(reading);

      const result = await service.findOne('r1', ownerUser);

      expect(result).toBe(reading);
    });

    it('should throw NotFoundException if reading does not exist', async () => {
      mockReadingRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('ghost', superAdminUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it("should throw NotFoundException if Owner reads another owner's reading", async () => {
      mockReadingRepo.findOne.mockResolvedValue({
        id: 'r1',
        binId: 'bin-1',
        bin: { id: 'bin-1', ownerId: 'other-owner' },
      });

      await expect(service.findOne('r1', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should allow Sub-Admin to read an in-district reading', async () => {
      const reading = {
        id: 'r1',
        binId: 'bin-1',
        bin: {
          id: 'bin-1',
          district: 'Daun Penh',
          locationName: 'Central Market',
        },
      };
      mockReadingRepo.findOne.mockResolvedValue(reading);
      (isMatchingDistrict as jest.Mock).mockReturnValue(true);

      const result = await service.findOne('r1', subAdminUser);

      expect(result).toBe(reading);
    });

    it('should throw NotFoundException if Sub-Admin reads out-of-district reading', async () => {
      mockReadingRepo.findOne.mockResolvedValue({
        id: 'r1',
        binId: 'bin-1',
        bin: {
          id: 'bin-1',
          district: 'Chamkar Mon',
          locationName: 'BKK',
        },
      });
      (isMatchingDistrict as jest.Mock).mockReturnValue(false);

      await expect(service.findOne('r1', subAdminUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw NotFoundException if reading has null bin and user is OWNER', async () => {
      mockReadingRepo.findOne.mockResolvedValue({
        id: 'r1',
        binId: 'bin-1',
        bin: null,
      });
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(service.findOne('r1', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should resolve bin via binRepo when relation is null for Sub-Admin', async () => {
      mockReadingRepo.findOne.mockResolvedValue({
        id: 'r1',
        binId: 'bin-1',
        bin: null,
      });
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'Daun Penh',
        locationName: 'Central Market',
      });
      (isMatchingDistrict as jest.Mock).mockReturnValue(true);

      const result = await service.findOne('r1', subAdminUser);

      expect(mockBinRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'bin-1' },
      });
      expect(result).toBeDefined();
    });
  });

  // ---------------------------------------------------------------------------
  // findByBin()
  // ---------------------------------------------------------------------------
  describe('findByBin', () => {
    it('should verify bin access via binsService then return readings', async () => {
      const readings = [{ id: 'r1' }, { id: 'r2' }];
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue(readings);

      const result = await service.findByBin('bin-1', ownerUser);

      expect(mockBinsService.findOneForUser).toHaveBeenCalledWith(
        'bin-1',
        ownerUser,
      );
      expect(mockReadingRepo.find).toHaveBeenCalledWith({
        where: { binId: 'bin-1' },
        order: { recordedAt: 'DESC' },
        take: 50,
      });
      expect(result).toBe(readings);
    });

    it('should use default limit of 50', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 50 }),
      );
    });

    it('should respect custom limit within bounds', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser, 100);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 100 }),
      );
    });

    it('should clamp limit to max 200', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser, 9999);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 200 }),
      );
    });

    it('should clamp limit to min 1 when zero', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser, 0);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 1 }),
      );
    });

    it('should clamp negative limit to 1', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser, -5);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 1 }),
      );
    });

    it('should truncate fractional limit before clamping', async () => {
      mockBinsService.findOneForUser.mockResolvedValue({ id: 'bin-1' });
      mockReadingRepo.find.mockResolvedValue([]);

      await service.findByBin('bin-1', ownerUser, 55.9);

      expect(mockReadingRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({ take: 55 }),
      );
    });

    it('should propagate NotFoundException from binsService', async () => {
      mockBinsService.findOneForUser.mockRejectedValue(
        new NotFoundException('Bin not found'),
      );

      await expect(service.findByBin('ghost', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockReadingRepo.find).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // assertCanAccessBin (private, tested indirectly)
  // ---------------------------------------------------------------------------
  describe('assertCanAccessBin (via findAll/findOne)', () => {
    it('should reuse provided bin object without extra binRepo lookup', async () => {
      const reading = {
        id: 'r1',
        binId: 'bin-1',
        bin: { id: 'bin-1', ownerId: 'owner-1' },
      };
      mockReadingRepo.findOne.mockResolvedValue(reading);

      await service.findOne('r1', ownerUser);

      expect(mockBinRepo.findOne).not.toHaveBeenCalled();
    });

    it('should look up bin when not provided', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-1',
      });
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ binId: 'bin-1' }, ownerUser);

      expect(mockBinRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'bin-1' },
      });
    });

    it('should pass locationName to isMatchingDistrict for Sub-Admin', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        district: 'Daun Penh',
        locationName: 'Central Market',
      });
      (isMatchingDistrict as jest.Mock).mockReturnValue(true);
      mockQueryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ binId: 'bin-1' }, subAdminUser);

      expect(isMatchingDistrict).toHaveBeenCalledWith(
        'Daun Penh',
        'Daun Penh',
        'Central Market',
      );
    });
  });
});
