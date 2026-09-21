import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { BinsService } from './bins.service';
import { SmartBin } from './entities/bin.entity';
import { BinStatus, BinStatusEnum } from './entities/bin-status.entity';
import { User, UserRole } from '../users/entities/user.entity';
import { getCanonicalDistrictVariants } from '../../common/utils/district-jurisdiction.util';
import { WebsocketService } from '../websocket/websocket.service';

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
    transaction: jest.fn().mockImplementation(async (cb: any) => {
      const entityManager = {
        insert: jest.fn().mockResolvedValue({}),
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((entity: any, dto: any) => dto),

        save: jest.fn(async (entity: any) => {
          if ('deviceEui' in entity) {
            return { id: 'bin-uuid-1', ...entity };
          }

          return { id: 'status-uuid-1', ...entity };
        }),
        createQueryBuilder: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnThis(),
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          getMany: jest.fn().mockResolvedValue([]),
          getOne: jest.fn().mockResolvedValue(null),
        }),
      };

      return cb(entityManager);
    }),
  };

  const mockWebsocketService = {
    emitToOwner: jest.fn(),
    emitToUser: jest.fn(),
    emitToSuperAdmins: jest.fn(),
    emitToAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
    emitToRole: jest.fn(),
    emitAll: jest.fn(),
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
        { provide: WebsocketService, useValue: mockWebsocketService },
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

    it('should filter by district when district filter is provided', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([]);

      await service.findAllForUser(adminUser, { district: 'Chamkar Mon' });

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...filterDist)',
        { filterDist: getCanonicalDistrictVariants('Chamkar Mon') },
      );
    });
  });

  describe('getStatsForUser', () => {
    const adminUser = {
      userId: 'admin-1',
      email: 'admin@example.com',
      role: UserRole.SUPER_ADMIN,
    };

    it('should calculate stats correctly', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([
        { id: '1', status: { status: BinStatusEnum.AVAILABLE } },
        { id: '2', status: { status: BinStatusEnum.WARNING } },
        { id: '3', status: { status: BinStatusEnum.FULL } },
        { id: '4', status: { status: BinStatusEnum.OFFLINE } },
        { id: '5', status: { status: BinStatusEnum.MAINTENANCE } },
      ]);

      const stats = await service.getStatsForUser(adminUser);

      expect(stats).toEqual({
        total: 5,
        available: 1,
        warning: 1,
        full: 1,
        offline: 1,
        maintenance: 1,
      });
    });

    it('should filter by district when district is provided to getStatsForUser', async () => {
      mockBinQueryBuilder.getMany.mockResolvedValue([]);

      await service.getStatsForUser(adminUser, 'Chamkar Mon');

      expect(mockBinQueryBuilder.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...statsDist)',
        { statsDist: getCanonicalDistrictVariants('Chamkar Mon') },
      );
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

      mockBinStatusRepo.create.mockImplementation((dto: any) => dto);

      await service.updateStatus('bin-1', BinStatusEnum.OFFLINE);

      expect(mockBinStatusRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          binId: 'bin-1',
          fillLevelPct: 0,
          status: BinStatusEnum.OFFLINE,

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

    it('should allow SUB_ADMIN to create bin in their assigned district', async () => {
      mockBinRepo.findOne
        .mockResolvedValueOnce(null) // device_eui check
        .mockResolvedValueOnce({
          id: 'bin-uuid-1',
          district: 'Daun Penh',
          locationName: 'Daun Penh · Riverside Walkway',
        }); // findOneById

      const result = await service.create(
        {
          name: 'Daun Penh Bin',
          deviceEui: 'EUI-DP-1',
          district: 'Daun Penh',
          locationName: 'Daun Penh · Riverside Walkway',
        } as any,
        subAdminUser,
      );

      expect(result).toBeDefined();
    });

    it('should auto-derive district from locationName when created by SUPER_ADMIN without district', async () => {
      mockBinRepo.findOne
        .mockResolvedValueOnce(null) // device_eui check
        .mockResolvedValueOnce({
          id: 'bin-uuid-tk',
          district: 'Toul Kork',
          locationName: 'Khan Toul Kork • (Street 528)',
        });

      const superAdminUser = {
        userId: 'admin-1',
        email: 'admin@smartbin.com',
        role: UserRole.SUPER_ADMIN,
      };

      const result = await service.create(
        {
          name: 'TK ng ha',
          deviceEui: 'EUI-TK-1',
          ownerId: 'owner-uuid-1',
          locationName: 'Khan Toul Kork • (Street 528)',
        },
        superAdminUser,
      );

      expect(result).toBeDefined();
    });

    it('should fall back to owner district when locationName contains non-district text', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
        district: 'Daun Penh',
      });
      mockBinRepo.findOne
        .mockResolvedValueOnce(null) // device_eui check
        .mockResolvedValueOnce({
          id: 'bin-uuid-rooftop',
          district: 'Daun Penh',
          locationName: 'Building A, Rooftop Sector 1',
        });

      let savedBinEntity: any = null;
      mockDataSource.transaction.mockImplementationOnce(async (cb: any) => {
        const em = {
          create: jest.fn((_, entity) => entity),
          save: jest.fn(async (entity: any) => {
            if ('deviceEui' in entity) {
              savedBinEntity = entity;
              return { id: 'bin-uuid-rooftop', ...entity };
            }
            return { id: 'status-uuid-1', ...entity };
          }),
        };
        return cb(em);
      });

      const superAdminUser = {
        userId: 'admin-1',
        email: 'admin@smartbin.com',
        role: UserRole.SUPER_ADMIN,
      };

      await service.create(
        {
          name: 'Rooftop Bin',
          deviceEui: 'EUI-ROOFTOP-1',
          ownerId: 'owner-uuid-1',
          locationName: 'Building A, Rooftop Sector 1',
        },
        superAdminUser,
      );

      expect(savedBinEntity).toBeDefined();
      expect(savedBinEntity.district).toBe('Daun Penh');
    });

    it('should canonicalize transliteration aliases like Tuol Kork to Toul Kork', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne
        .mockResolvedValueOnce(null) // device_eui check
        .mockResolvedValueOnce({
          id: 'bin-uuid-tk-alias',
          district: 'Toul Kork',
        });

      let savedBinEntity: any = null;
      mockDataSource.transaction.mockImplementationOnce(async (cb: any) => {
        const em = {
          create: jest.fn((_, entity) => entity),
          save: jest.fn(async (entity: any) => {
            if ('deviceEui' in entity) {
              savedBinEntity = entity;
              return { id: 'bin-uuid-tk-alias', ...entity };
            }
            return { id: 'status-uuid-1', ...entity };
          }),
        };
        return cb(em);
      });

      const superAdminUser = {
        userId: 'admin-1',
        email: 'admin@smartbin.com',
        role: UserRole.SUPER_ADMIN,
      };

      await service.create(
        {
          name: 'Tuol Kork Bin',
          deviceEui: 'EUI-TK-ALIAS-1',
          ownerId: 'owner-uuid-1',
          district: 'Tuol Kork',
        },
        superAdminUser,
      );

      expect(savedBinEntity).toBeDefined();
      expect(savedBinEntity.district).toBe('Toul Kork');
    });

    it('should reject SUB_ADMIN attempting to create bin in another district with 403 Forbidden', async () => {
      await expect(async () => {
        await service.create(
          {
            name: 'Chamkar Mon Bin',
            deviceEui: 'EUI-CM-1',
            district: 'Chamkar Mon',
            locationName: 'Independence Monument Sector 1',
          } as any,
          subAdminUser,
        );
      }).rejects.toThrow(ForbiddenException);
    });

    it('should reject SUB_ADMIN attempting to update bin outside their district with 403 Forbidden', async () => {
      mockBinRepo.findOne.mockResolvedValue({
        id: 'bin-cm',
        district: 'Chamkar Mon',
        locationName: 'Chamkar Mon · BKK1',
      });

      await expect(async () => {
        await service.update('bin-cm', { name: 'Illegal Edit' }, subAdminUser);
      }).rejects.toThrow(ForbiddenException);
    });

    it('should allow TECHNICIAN to view all bins across districts', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          { id: 'b1', district: 'Daun Penh' },
          { id: 'b2', district: 'Chamkar Mon' },
          { id: 'b3', district: 'Toul Kork' },
        ]),
      };
      mockBinRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAllForUser(technicianUser, {});
      expect(result).toHaveLength(3);
      expect(qb.andWhere).not.toHaveBeenCalledWith(
        'bin.ownerId = :ownerId',
        expect.anything(),
      );
    });

    it('should allow SUB_ADMIN to simulate sensor reading for a bin in their district', async () => {
      mockBinRepo.findOne
        .mockResolvedValueOnce({
          id: 'bin-dp',
          district: 'Daun Penh',
          locationName: 'Daun Penh Sector 1',
          criticalThreshold: 90,
          warningThreshold: 75,
          status: { status: BinStatusEnum.AVAILABLE },
        }) // findOne for validation
        .mockResolvedValueOnce({
          id: 'bin-dp',
          district: 'Daun Penh',
          locationName: 'Daun Penh Sector 1',
          status: { status: BinStatusEnum.AVAILABLE },
        }); // findOneById return

      const result = await service.simulateSensorReading(
        'bin-dp',
        subAdminUser,
        50,
      );
      expect(result).toBeDefined();
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'bin:updated',
        expect.objectContaining({ binId: 'bin-dp', district: 'Daun Penh' }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Daun Penh',
        'bin:updated',
        expect.objectContaining({ binId: 'bin-dp' }),
      );
      expect(mockWebsocketService.emitToAdmins).not.toHaveBeenCalled();
    });

    it('should reject SUB_ADMIN attempting to simulate sensor reading for a bin outside their district with 403 Forbidden', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-cm',
        district: 'Chamkar Mon',
        locationName: 'Chamkar Mon · BKK1',
        criticalThreshold: 90,
        warningThreshold: 75,
        status: { status: BinStatusEnum.AVAILABLE },
      });

      await expect(
        service.simulateSensorReading('bin-cm', subAdminUser, 80),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow SUPER_ADMIN to simulate sensor reading for any bin', async () => {
      const superAdminUser = {
        userId: 'admin-1',
        email: 'superadmin@smartbin.com',
        role: UserRole.SUPER_ADMIN,
      };

      mockBinRepo.findOne
        .mockResolvedValueOnce({
          id: 'bin-cm',
          district: 'Chamkar Mon',
          locationName: 'Chamkar Mon · BKK1',
          criticalThreshold: 90,
          warningThreshold: 75,
          status: { status: BinStatusEnum.AVAILABLE },
        })
        .mockResolvedValueOnce({
          id: 'bin-cm',
          district: 'Chamkar Mon',
          locationName: 'Chamkar Mon · BKK1',
        });

      const result = await service.simulateSensorReading(
        'bin-cm',
        superAdminUser,
        95,
      );
      expect(result).toBeDefined();
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'bin:updated',
        expect.objectContaining({ binId: 'bin-cm', district: 'Chamkar Mon' }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Chamkar Mon',
        'bin:updated',
        expect.objectContaining({ binId: 'bin-cm' }),
      );
      expect(mockWebsocketService.emitToAdmins).not.toHaveBeenCalled();
    });

    it('should filter bins by district for SUB_ADMIN in findAllForUser', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest
          .fn()
          .mockResolvedValue([{ id: 'b1', district: 'Daun Penh' }]),
      };
      mockBinRepo.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAllForUser(subAdminUser, {});
      expect(result).toHaveLength(1);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should fail closed in findAllForUser if SUB_ADMIN has no assigned district', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      mockBinRepo.createQueryBuilder.mockReturnValue(qb);

      const noDistrictSubAdmin = {
        userId: 'sub-no-dist',
        email: 'sub@smartbin.com',
        role: UserRole.SUB_ADMIN,
        district: null,
      };

      const result = await service.findAllForUser(noDistrictSubAdmin, {});
      expect(result).toHaveLength(0);
      expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
    });

    it('should filter stats by district for SUB_ADMIN in getStatsForUser', async () => {
      const qb = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: 'b1',
            district: 'Daun Penh',
            status: { status: BinStatusEnum.AVAILABLE, fillLevelPct: 20 },
          },
        ]),
      };
      mockBinRepo.createQueryBuilder.mockReturnValue(qb);

      const stats = await service.getStatsForUser(subAdminUser);
      expect(stats.total).toBe(1);
      expect(stats.available).toBe(1);
      expect(qb.andWhere).toHaveBeenCalledWith(
        'LOWER(TRIM(bin.district)) IN (:...subAdminDist)',
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should allow SUB_ADMIN to get bin in their district in findOneForUser', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-dp',
        district: 'Daun Penh',
        locationName: 'Daun Penh Sector 1',
      });

      const bin = await service.findOneForUser('bin-dp', subAdminUser);
      expect(bin).toBeDefined();
      expect(bin.id).toBe('bin-dp');
    });

    it('should throw NotFoundException when SUB_ADMIN accesses bin outside district in findOneForUser', async () => {
      mockBinRepo.findOne.mockResolvedValueOnce({
        id: 'bin-cm',
        district: 'Chamkar Mon',
        locationName: 'Chamkar Mon · BKK1',
      });

      await expect(
        service.findOneForUser('bin-cm', subAdminUser),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
