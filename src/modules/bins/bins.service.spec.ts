import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { BinsService } from './bins.service';
import { SmartBin } from './entities/bin.entity';
import { BinStatus, BinStatusEnum } from './entities/bin-status.entity';
import { User, UserRole } from '../users/entities/user.entity';

describe('BinsService', () => {
  let service: BinsService;

  const mockBinQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const mockBinRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    softDelete: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockBinQueryBuilder),
  };

  const mockBinStatusRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };

  const mockUserRepo = {
    findOne: jest.fn(),
  };

  const mockDataSource = {
    // eslint-disable-next-line @typescript-eslint/require-await
    transaction: jest.fn().mockImplementation(async (cb: any) => {
      const entityManager = {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        create: jest.fn((entity: any, dto: any) => dto),
        // eslint-disable-next-line @typescript-eslint/require-await
        save: jest.fn(async (entity: any) => {
          if ('deviceEui' in entity) {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-return
            return { id: 'bin-uuid-1', ...entity };
          }
          // eslint-disable-next-line @typescript-eslint/no-unsafe-return
          return { id: 'status-uuid-1', ...entity };
        }),
      };
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call
      return cb(entityManager);
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BinsService,
        { provide: getRepositoryToken(SmartBin), useValue: mockBinRepo },
        { provide: getRepositoryToken(BinStatus), useValue: mockBinStatusRepo },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: DataSource, useValue: mockDataSource },
      ],
    }).compile();

    service = module.get<BinsService>(BinsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const createDto = {
      name: 'Test Bin',
      deviceEui: 'EUI-TEST-001',
      locationName: 'Test Location',
      ownerId: 'owner-uuid-1',
    };

    it('should successfully create a bin and initialize bin status when owner has OWNER role', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
      });
      // assertDeviceEuiAvailable check
      mockBinRepo.findOne.mockResolvedValueOnce(null);
      // findOneById call after creation
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-uuid-1',
        ...createDto,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 0 },
        owner: {
          id: 'owner-uuid-1',
          name: 'Owner',
          email: 'owner@example.com',
        },
      });

      const result = await service.create(createDto);

      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'owner-uuid-1' },
      });
      expect(mockDataSource.transaction).toHaveBeenCalled();
      expect(result).toHaveProperty('id', 'bin-uuid-1');
      expect(result.name).toBe('Test Bin');
    });

    it('should throw BadRequestException if owner user does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);

      await expect(service.create(createDto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException if assigned user has COLLECTOR role instead of OWNER', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'collector-uuid-1',
        role: UserRole.COLLECTOR,
      });

      await expect(service.create(createDto)).rejects.toThrow(
        'Invalid ownerId: user "owner-uuid-1" does not have the OWNER role',
      );
    });

    it('should throw BadRequestException if assigned user has SUPER_ADMIN role instead of OWNER', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'admin-uuid-1',
        role: UserRole.SUPER_ADMIN,
      });

      await expect(service.create(createDto)).rejects.toThrow(
        'Invalid ownerId: user "owner-uuid-1" does not have the OWNER role',
      );
    });

    it('should throw BadRequestException if warningThreshold is greater than criticalThreshold', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        service.create({
          ...createDto,
          warningThreshold: 95,
          criticalThreshold: 80,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw ConflictException if deviceEui already exists', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-existing',
        deviceEui: 'EUI-TEST-001',
      });

      await expect(service.create(createDto)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('findAllForUser', () => {
    const adminUser = {
      userId: 'admin-1',
      email: 'admin@example.com',
      role: UserRole.SUPER_ADMIN,
    };
    const ownerUser = {
      userId: 'owner-1',
      email: 'owner@example.com',
      role: UserRole.OWNER,
    };

    it('should return all bins for SUPER_ADMIN without scope constraint', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([
        { id: 'bin-1', name: 'Bin 1' },
        { id: 'bin-2', name: 'Bin 2' },
      ]);

      const result = await service.findAllForUser(adminUser);

      expect(mockBinQueryBuilder.getMany).toHaveBeenCalled();
      expect(result).toHaveLength(2);
    });

    it('should filter by ownerId for SUPER_ADMIN when ownerId filter is provided', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([
        { id: 'bin-1', ownerId: 'owner-123' },
      ]);

      await service.findAllForUser(adminUser, { ownerId: 'owner-123' });

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :filterOwnerId',
        { filterOwnerId: 'owner-123' },
      );
    });

    it('should restrict query to ownerId for OWNER role', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([]);

      await service.findAllForUser(ownerUser);

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        'bin.ownerId = :userOwnerId',
        { userOwnerId: 'owner-1' },
      );
    });

    it('should filter by search query with SQL wildcard escaping', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([]);

      await service.findAllForUser(adminUser, { search: 'Bin%1_Test' });

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        '(LOWER(bin.name) LIKE LOWER(:term) OR LOWER(bin.locationName) LIKE LOWER(:term) OR LOWER(bin.deviceEui) LIKE LOWER(:term))',
        { term: '%Bin\\%1\\_Test%' },
      );
    });

    it('should filter by status when status filter is provided', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([]);

      await service.findAllForUser(adminUser, { status: BinStatusEnum.FULL });

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        'status.status = :statusFilter',
        { statusFilter: BinStatusEnum.FULL },
      );
    });
  });

  describe('getStatsForUser', () => {
    it('should calculate stats correctly', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([
        { id: '1', status: { status: BinStatusEnum.AVAILABLE } },
        { id: '2', status: { status: BinStatusEnum.WARNING } },
        { id: '3', status: { status: BinStatusEnum.FULL } },
        { id: '4', status: { status: BinStatusEnum.OFFLINE } },
        { id: '5', status: { status: BinStatusEnum.MAINTENANCE } },
      ]);

      const stats = await service.getStatsForUser({
        userId: 'admin-1',
        email: 'admin@example.com',
        role: UserRole.SUPER_ADMIN,
      });

      expect(stats).toEqual({
        total: 5,
        available: 1,
        warning: 1,
        full: 1,
        offline: 1,
        maintenance: 1,
      });
    });
  });

  describe('findOneForUser', () => {
    const adminUser = {
      userId: 'admin-1',
      email: 'admin@example.com',
      role: UserRole.SUPER_ADMIN,
    };
    const ownerUser = {
      userId: 'owner-1',
      email: 'owner@example.com',
      role: UserRole.OWNER,
    };

    it('should throw NotFoundException if bin does not exist', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(
        service.findOneForUser('invalid-id', adminUser),
      ).rejects.toThrow(NotFoundException);
    });

    it('should return bin for SUPER_ADMIN even if owned by another user', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-999',
      });

      const bin = await service.findOneForUser('bin-1', adminUser);

      expect(bin).toBeDefined();
      expect(bin.id).toBe('bin-1');
    });

    it('should throw NotFoundException for OWNER user accessing bin owned by someone else', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-999',
      });

      await expect(service.findOneForUser('bin-1', ownerUser)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return bin for OWNER user accessing their own bin', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'owner-1',
      });

      const bin = await service.findOneForUser('bin-1', ownerUser);

      expect(bin).toBeDefined();
      expect(bin.id).toBe('bin-1');
    });
  });

  describe('update', () => {
    it('should update bin properties successfully', async () => {
      const existingBin = {
        id: 'bin-1',
        name: 'Old Name',
        deviceEui: 'EUI-OLD',
        warningThreshold: 80,
        criticalThreshold: 90,
      };

      mockBinRepo.findOne.mockResolvedValueOnce(existingBin); // findOne inside update
      mockBinRepo.save.mockResolvedValueOnce({
        ...existingBin,
        name: 'New Name',
      });
      mockBinRepo.findOne.mockResolvedValueOnce({
        ...existingBin,
        name: 'New Name',
      }); // findOneById return

      const result = await service.update('bin-1', { name: 'New Name' });

      expect(mockBinRepo.save).toHaveBeenCalled();
      expect(result.name).toBe('New Name');
    });

    it('should throw NotFoundException if bin to update is not found', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(
        service.update('invalid-id', { name: 'New' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if update violates threshold order', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        warningThreshold: 80,
        criticalThreshold: 90,
      });

      await expect(
        service.update('bin-1', { warningThreshold: 95 }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('updateStatus', () => {
    it('should update bin status and set recordedAt timestamp', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        name: 'Test Bin',
        status: { status: BinStatusEnum.MAINTENANCE },
      });
      mockBinStatusRepo.findOne.mockResolvedValue({
        id: 'status-1',
        binId: 'bin-1',
        status: BinStatusEnum.AVAILABLE,
      });

      const result = await service.updateStatus(
        'bin-1',
        BinStatusEnum.MAINTENANCE,
      );

      expect(mockBinStatusRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          status: BinStatusEnum.MAINTENANCE,
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          recordedAt: expect.any(Date),
        }),
      );
      expect(result).toBeDefined();
    });

    it('should create new BinStatus if none existed before', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-1',
        name: 'Test Bin',
      });
      mockBinStatusRepo.findOne.mockResolvedValue(null);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      mockBinStatusRepo.create.mockImplementation((dto: any) => dto);

      await service.updateStatus('bin-1', BinStatusEnum.OFFLINE);

      expect(mockBinStatusRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          binId: 'bin-1',
          fillLevelPct: 0,
          status: BinStatusEnum.OFFLINE,
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          recordedAt: expect.any(Date),
        }),
      );
      expect(mockBinStatusRepo.save).toHaveBeenCalled();
    });
  });

  describe('assignOwner', () => {
    it('should reassign owner when target owner exists and has OWNER role', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'new-owner-id',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'old-owner-id',
      });
      mockBinRepo.save.mockResolvedValue({
        id: 'bin-1',
        ownerId: 'new-owner-id',
      });
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-1',
        ownerId: 'new-owner-id',
      });

      const result = await service.assignOwner('bin-1', 'new-owner-id');

      expect(mockBinRepo.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException if bin does not exist during assignOwner', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'new-owner-id',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(
        service.assignOwner('invalid-bin', 'new-owner-id'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('remove', () => {
    it('should soft-delete bin when bin exists', async () => {
      mockBinRepo.findOne.mockResolvedValue({ id: 'bin-1' });

      await service.remove('bin-1');

      expect(mockBinRepo.softDelete).toHaveBeenCalledWith('bin-1');
    });

    it('should throw NotFoundException when bin to delete is not found', async () => {
      mockBinRepo.findOne.mockResolvedValue(null);

      await expect(service.remove('invalid-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
