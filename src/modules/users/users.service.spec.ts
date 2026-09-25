import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { promises as fs } from 'fs';
import { UserService } from './users.service';
import { User, UserRole } from './entities/user.entity';
import { UserLoginEvent } from './entities/user-login-event.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import {
  getCanonicalDistrictVariants,
  RequestUserWithDistrict,
} from '../../common/utils/district-jurisdiction.util';
import { UserRole as CommonUserRole } from '../../common/enums/role.enum';

jest.mock('bcrypt');

describe('UserService', () => {
  let service: UserService;

  const mockUserQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    setLock: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
    getOne: jest.fn(),
  };

  const mockBinRepo = {
    findBy: jest.fn(),
    count: jest.fn(),
    save: jest.fn(),
  };

  const mockLoginEventRepo = {
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
  };

  const mockUserRepo: any = {
    findOne: jest.fn(),
    find: jest.fn(),
    findBy: jest
      .fn()
      .mockImplementation((...args: any[]) => mockBinRepo.findBy(...args)),
    count: jest.fn(),
    create: jest.fn(),
    save: jest.fn().mockImplementation((...args: any[]) => {
      if (args[0] === SmartBin) {
        return mockBinRepo.save(args[1]);
      }
      return args[0];
    }),
    remove: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockUserQueryBuilder),
    manager: {
      transaction: jest.fn(),
    },
  };

  const mockDataSource = {
    transaction: jest
      .fn()
      .mockImplementation(async (cb: any) => cb(mockUserRepo)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUserRepo.findOne = jest.fn();
    mockUserRepo.save = jest.fn().mockImplementation((...args: any[]) => {
      if (args[0] === SmartBin) {
        return mockBinRepo.save(args[1]);
      }
      return Promise.resolve(args[0]);
    });
    mockUserRepo.createQueryBuilder.mockReturnValue(mockUserQueryBuilder);
    mockUserRepo.manager.transaction.mockImplementation(async (cb: any) => {
      return cb(mockUserRepo);
    });
    mockDataSource.transaction.mockImplementation(async (cb: any) => {
      return cb(mockUserRepo);
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UserService,
        {
          provide: getRepositoryToken(User),
          useValue: mockUserRepo,
        },
        {
          provide: getRepositoryToken(SmartBin),
          useValue: mockBinRepo,
        },
        {
          provide: getRepositoryToken(UserLoginEvent),
          useValue: mockLoginEventRepo,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
      ],
    }).compile();

    service = module.get<UserService>(UserService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('create', () => {
    const dto = {
      name: 'Test User',
      email: 'Test@example.com',
      password: 'password123',
      role: UserRole.OWNER,
      location: 'HCM',
    };

    it('should create and return user if email is not in use', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
        id: 'user-1',
        name: 'Test User',
        email: 'test@example.com',
      });
      (bcrypt.hash as jest.Mock).mockResolvedValue('$2b$10$hashedpassword');
      mockUserRepo.create.mockReturnValue({
        id: 'user-1',
        ...dto,
        email: 'test@example.com',
      });
      mockUserRepo.save.mockResolvedValue({ id: 'user-1' });

      const result = await service.create(dto);
      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'test@example.com' },
      });
      expect(result).toHaveProperty('id', 'user-1');
    });

    it('should throw ConflictException if email exists', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'existing-id' });

      await expect(service.create(dto)).rejects.toThrow(ConflictException);
    });

    it('should successfully create a SUB_ADMIN user with assigned district', async () => {
      const subAdminDto = {
        name: 'Daun Penh Admin',
        email: 'daunpenh@smartbin.gov',
        password: 'Password123!',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'sub-1', ...subAdminDto });
      (bcrypt.hash as jest.Mock).mockResolvedValue('$2b$10$hashedpassword');
      mockUserRepo.create.mockReturnValue({ id: 'sub-1', ...subAdminDto });
      mockUserRepo.save.mockResolvedValue({ id: 'sub-1' });

      const result = await service.create(subAdminDto);
      expect(result).toHaveProperty('id', 'sub-1');
      expect(mockUserRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          role: UserRole.SUB_ADMIN,
          district: 'Daun Penh',
        }),
      );
    });

    it('should throw BadRequestException if SUB_ADMIN is created without district', async () => {
      const invalidSubAdminDto = {
        name: 'Invalid Sub Admin',
        email: 'nosub@smartbin.gov',
        password: 'Password123!',
        role: UserRole.SUB_ADMIN,
      };
      mockUserRepo.findOne.mockResolvedValueOnce(null);

      await expect(service.create(invalidSubAdminDto)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('isUserInSubAdminDistrict', () => {
    it('should return false if subAdminDistrict is null or empty', async () => {
      expect(await service.isUserInSubAdminDistrict('u1', null)).toBe(false);
      expect(await service.isUserInSubAdminDistrict('u1', '')).toBe(false);
    });

    it('should return false if user does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      expect(await service.isUserInSubAdminDistrict('none', 'Daun Penh')).toBe(
        false,
      );
    });

    it('should return false if user is SUPER_ADMIN or SUB_ADMIN', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'admin1',
        role: UserRole.SUPER_ADMIN,
        district: 'Daun Penh',
      });
      expect(
        await service.isUserInSubAdminDistrict('admin1', 'Daun Penh'),
      ).toBe(false);

      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'sub1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });
      expect(await service.isUserInSubAdminDistrict('sub1', 'Daun Penh')).toBe(
        false,
      );
    });

    it('should return true if owner has explicit district matching Sub-Admin district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Daun Penh',
      });
      expect(await service.isUserInSubAdminDistrict('o1', 'Daun Penh')).toBe(
        true,
      );
    });

    it('should return false if owner has explicitly different district, even with an in-district SmartBin', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
        smartBins: [
          {
            id: 'b1',
            district: 'Daun Penh',
            deletedAt: null,
          },
        ],
      });
      const res = await service.isUserInSubAdminDistrict('o1', 'Daun Penh');
      expect(res).toBe(false);
    });

    it('should return true if owner has no district but location matches Sub-Admin district', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: null,
        location: 'Daun Penh',
      });
      expect(await service.isUserInSubAdminDistrict('o1', 'Daun Penh')).toBe(
        true,
      );
    });

    it('should return false if owner location contains Sub-Admin district as a substring', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: null,
        location: 'Stueng Mean Chey',
      });
      expect(await service.isUserInSubAdminDistrict('o1', 'Mean Chey')).toBe(
        false,
      );
    });

    it('should return true if owner has no district and no location, but owns an in-district SmartBin', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: null,
        location: null,
        smartBins: [
          {
            id: 'b1',
            district: 'Daun Penh',
            deletedAt: null,
          },
        ],
      });
      expect(await service.isUserInSubAdminDistrict('o1', 'Daun Penh')).toBe(
        true,
      );
    });

    it('should return false if owner has no district and in-district SmartBin is soft-deleted', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'o1',
        role: UserRole.OWNER,
        district: null,
        location: null,
        smartBins: [
          {
            id: 'b1',
            district: 'Daun Penh',
            deletedAt: new Date(),
          },
        ],
      });
      expect(await service.isUserInSubAdminDistrict('o1', 'Daun Penh')).toBe(
        false,
      );
    });
  });

  describe('findAll', () => {
    it('should return list of users for Super Admin', async () => {
      mockUserRepo.find.mockResolvedValue([{ id: '1' }]);
      const result = await service.findAll();
      expect(result).toEqual([{ id: '1' }]);
    });

    it('should filter users by district and exclude admin roles for Sub-Admin', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserQueryBuilder.getMany.mockResolvedValue([
        { id: 'u1', district: 'Daun Penh' },
      ]);

      const result = await service.findAll(subAdmin);

      expect(mockUserQueryBuilder.where).toHaveBeenCalledWith(
        'user.role NOT IN (:...excludedRoles)',
        {
          excludedRoles: [UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN],
        },
      );
      expect(mockUserQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(LOWER(TRIM(user.district)) IN (:...variants) OR ((user.district IS NULL OR TRIM(user.district) = '') AND (LOWER(TRIM(user.location)) IN (:...variants) OR EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.owner_id = user.id AND sb.deleted_at IS NULL AND LOWER(TRIM(sb.district)) IN (:...variants)))))",
        expect.objectContaining({
          variants: getCanonicalDistrictVariants('Daun Penh'),
        }),
      );
      expect(result).toEqual([{ id: 'u1', district: 'Daun Penh' }]);
    });

    it('should return empty array if Sub-Admin has no assigned district', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@smartbin.io',
        role: UserRole.SUB_ADMIN,
        district: null,
      };

      const result = await service.findAll(subAdmin);
      expect(result).toEqual([]);
    });
  });

  describe('findOne', () => {
    it('should return user if found', async () => {
      mockUserRepo.findOne.mockResolvedValue({ id: '1', name: 'User 1' });
      const result = await service.findOne('1');
      expect(result).toEqual({ id: '1', name: 'User 1' });
    });

    it('should throw NotFoundException if not found', async () => {
      mockUserRepo.findOne.mockResolvedValue(null);
      await expect(service.findOne('999')).rejects.toThrow(NotFoundException);
    });
  });

  describe('findByEmail', () => {
    it('should find user with normalized email', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: '1',
        email: 'test@example.com',
      });
      const result = await service.findByEmail('  TEST@Example.com ');
      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { email: 'test@example.com' },
        select: expect.any(Object),
      });
      expect(result).toEqual({ id: '1', email: 'test@example.com' });
    });
  });

  describe('getProfile', () => {
    it('should delegate to findOne', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: '1' } as any);
      const res = await service.getProfile('1');
      expect(res).toEqual({ id: '1' });
    });
  });

  describe('updateProfile', () => {
    const user = {
      id: '1',
      name: 'Old',
      email: 'old@example.com',
      avatar_url: null,
      phone: null,
    };

    it('should update profile successfully', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user }) // first findOne
        .mockResolvedValueOnce(null) // conflict check for new email
        .mockResolvedValueOnce({
          ...user,
          name: 'New',
          email: 'new@example.com',
        }); // findOne in return

      mockUserRepo.save.mockResolvedValue(true);

      const result = await service.updateProfile('1', {
        name: 'New',
        email: 'new@example.com',
        avatar_url: 'http://img.com',
        phone: '123456',
      });

      expect(mockUserRepo.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it('should throw NotFoundException if profile does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateProfile('999', { name: 'X' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException if new email is in use', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({ id: '2', email: 'taken@example.com' });

      await expect(
        service.updateProfile('1', { email: 'taken@example.com' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should ignore and not modify jurisdiction fields (district, location) on profile update', async () => {
      const subAdminUser = {
        id: '1',
        name: 'Sub Admin',
        email: 'subadmin@example.com',
        district: 'Daun Penh',
        location: 'Sector 1',
        avatar_url: null,
        phone: null,
      };

      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...subAdminUser })
        .mockResolvedValueOnce({ ...subAdminUser, name: 'Updated Sub Admin' });

      mockUserRepo.save.mockImplementation(async (savedUser: any) => {
        expect(savedUser.district).toBe('Daun Penh');
        expect(savedUser.location).toBe('Sector 1');
        return savedUser;
      });

      const result = await service.updateProfile('1', {
        name: 'Updated Sub Admin',
        ...({ district: 'Sen Sok', location: 'New Location' } as any),
      });

      expect(mockUserRepo.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });
  });

  describe('changePassword', () => {
    it('should change password successfully', async () => {
      mockUserQueryBuilder.getOne.mockResolvedValue({
        id: '1',
        passwordHash: '$2b$10$oldhash',
      });
      (bcrypt.compare as jest.Mock)
        .mockResolvedValueOnce(true) // current password matches
        .mockResolvedValueOnce(false); // new password is not same as current
      (bcrypt.hash as jest.Mock).mockResolvedValue('$2b$10$newhash');
      mockUserRepo.save.mockResolvedValue(true);

      const res = await service.changePassword('1', {
        currentPassword: 'old',
        newPassword: 'new',
      });
      expect(res).toEqual({ message: 'Password changed successfully' });
    });

    it('should throw NotFoundException if user not found', async () => {
      mockUserQueryBuilder.getOne.mockResolvedValue(null);
      await expect(
        service.changePassword('99', {
          currentPassword: 'o',
          newPassword: 'n',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if current password incorrect', async () => {
      mockUserQueryBuilder.getOne.mockResolvedValue({
        id: '1',
        passwordHash: 'hash',
      });
      (bcrypt.compare as jest.Mock).mockResolvedValueOnce(false);

      await expect(
        service.changePassword('1', {
          currentPassword: 'wrong',
          newPassword: 'n',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if new password is same as current', async () => {
      mockUserQueryBuilder.getOne.mockResolvedValue({
        id: '1',
        passwordHash: 'hash',
      });
      (bcrypt.compare as jest.Mock)
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(true);

      await expect(
        service.changePassword('1', {
          currentPassword: 'same',
          newPassword: 'same',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('createOwner', () => {
    const dto = {
      name: 'Owner',
      email: 'owner@example.com',
      password: 'pass',
      phone: '123',
      location: 'HN',
    };

    it('should create owner successfully', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'owner-1', ...dto, role: UserRole.OWNER });
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      mockUserRepo.create.mockReturnValue({ id: 'owner-1', ...dto });
      mockUserRepo.save.mockResolvedValue({ id: 'owner-1' });

      const res = await service.createOwner(dto);
      expect(res).toHaveProperty('id', 'owner-1');
    });

    it('should throw ConflictException if owner email exists', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'existing' });
      await expect(service.createOwner(dto)).rejects.toThrow(ConflictException);
    });
  });

  describe('findAllOwners', () => {
    it('should return formatted owner list with search and filter', async () => {
      const mockOwners = [
        {
          id: 'o1',
          name: 'Owner 1',
          email: 'o1@test.com',
          phone: '123',
          role: UserRole.OWNER,
          isActive: true,
          smartBins: [
            {
              id: 'b1',
              name: 'Bin 1',
              deviceEui: 'EUI1',
              locationName: 'Loc 1',
            },
          ],
        },
        {
          id: 'o2',
          name: 'Owner 2',
          email: 'o2@test.com',
          role: UserRole.OWNER,
          isActive: false,
          smartBins: null,
        },
      ];
      mockUserQueryBuilder.getMany.mockResolvedValue(mockOwners);

      const res = await service.findAllOwners('Owner', true);
      expect(res).toHaveLength(2);
      expect(res[0].smartBinCount).toBe(1);
      expect(res[1].smartBinCount).toBe(0);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL',
      );
    });

    it('should filter smart bins by district for Sub-Admin', async () => {
      mockUserQueryBuilder.getMany.mockResolvedValue([]);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      await service.findAllOwners(undefined, undefined, subAdmin);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL AND LOWER(TRIM(bin.district)) IN (:...subAdminBinDist)',
        { subAdminBinDist: getCanonicalDistrictVariants('Daun Penh') },
      );
      expect(mockUserQueryBuilder.andWhere).toHaveBeenCalledWith(
        "(LOWER(TRIM(user.district)) IN (:...subAdminDist) OR ((user.district IS NULL OR TRIM(user.district) = '') AND (LOWER(TRIM(user.location)) IN (:...subAdminDist) OR EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.owner_id = user.id AND sb.deleted_at IS NULL AND LOWER(TRIM(sb.district)) IN (:...subAdminDist)))))",
        { subAdminDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should join with 1 = 0 if Sub-Admin has no assigned district in findAllOwners', async () => {
      mockUserQueryBuilder.getMany.mockResolvedValue([]);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: null,
      };
      await service.findAllOwners(undefined, undefined, subAdmin);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL AND 1 = 0',
      );
    });
  });

  describe('findOwnerById', () => {
    beforeEach(() => {
      mockUserRepo.findOne.mockImplementation(async () =>
        mockUserQueryBuilder.getOne(),
      );
    });

    it('should return single owner details', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        email: 'o1@test.com',
        role: UserRole.OWNER,
        isActive: true,
        smartBins: [
          {
            id: 'b1',
            name: 'B1',
            deviceEui: 'E1',
            locationName: 'L1',
            latitude: '10.5',
            longitude: '106.5',
          },
        ],
      };
      mockUserQueryBuilder.getOne.mockResolvedValue(owner);

      const res = await service.findOwnerById('o1');
      expect(res.id).toBe('o1');
      expect(res.smartBins[0].latitude).toBe(10.5);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL',
      );
    });

    it('should filter smart bins by district for Sub-Admin in findOwnerById', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        email: 'o1@test.com',
        role: UserRole.OWNER,
        isActive: true,
        smartBins: [],
      };
      mockUserQueryBuilder.getOne.mockResolvedValue(owner);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      await service.findOwnerById('o1', subAdmin);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL AND LOWER(TRIM(bin.district)) IN (:...subAdminBinDist)',
        { subAdminBinDist: getCanonicalDistrictVariants('Daun Penh') },
      );
    });

    it('should join with 1 = 0 if Sub-Admin has no assigned district in findOwnerById', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        email: 'o1@test.com',
        role: UserRole.OWNER,
        isActive: true,
        smartBins: [],
      };
      mockUserQueryBuilder.getOne.mockResolvedValue(owner);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: '',
      };

      await service.findOwnerById('o1', subAdmin);
      expect(mockUserQueryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'user.smartBins',
        'bin',
        'bin.deletedAt IS NULL AND 1 = 0',
      );
    });

    it('should throw ForbiddenException if Sub-Admin attempts to view owner whose location is a substring match for district', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        email: 'o1@test.com',
        role: UserRole.OWNER,
        isActive: true,
        district: null,
        location: 'Stueng Mean Chey',
        smartBins: [],
      };
      mockUserQueryBuilder.getOne.mockResolvedValue(owner);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Mean Chey',
      };

      await expect(service.findOwnerById('o1', subAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should throw ForbiddenException if Sub-Admin attempts to view owner whose bins are only in another district (auth leak prevention)', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        email: 'o1@test.com',
        role: UserRole.OWNER,
        district: null,
        location: null,
        smartBins: [{ id: 'b1', district: 'Chamkar Mon' }],
      };
      mockUserQueryBuilder.getOne.mockResolvedValue(owner);
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };

      await expect(service.findOwnerById('o1', subAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('should throw NotFoundException if owner not found', async () => {
      mockUserQueryBuilder.getOne.mockResolvedValue(null);
      await expect(service.findOwnerById('none')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateOwner', () => {
    it('should update owner details successfully', async () => {
      const owner = { id: 'o1', role: UserRole.OWNER, email: 'old@test.com' };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner) // find owner
        .mockResolvedValueOnce(null) // email check
        .mockResolvedValueOnce({ ...owner, name: 'Updated' }); // findOne in return
      mockUserRepo.save.mockResolvedValue(true);

      const res = await service.updateOwner('o1', {
        name: 'Updated',
        email: 'new@test.com',
        isActive: false,
      });
      expect(res).toBeDefined();
    });

    it('should throw NotFoundException if owner does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.updateOwner('none', {})).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw ConflictException if new email is taken', async () => {
      const owner = { id: 'o1', role: UserRole.OWNER, email: 'old@test.com' };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner)
        .mockResolvedValueOnce({ id: 'o2', email: 'new@test.com' });

      await expect(
        service.updateOwner('o1', { email: 'new@test.com' }),
      ).rejects.toThrow(ConflictException);
    });

    it('should throw ForbiddenException if Sub-Admin attempts to update owner in different district with in-district bin', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      const owner = {
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
        smartBins: [{ id: 'b1', district: 'Daun Penh', deletedAt: null }],
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner)
        .mockResolvedValueOnce(owner);

      await expect(
        service.updateOwner('o1', { name: 'New Name' }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('toggleOwnerStatus', () => {
    it('should update isActive status', async () => {
      const owner = { id: 'o1', role: UserRole.OWNER, isActive: true };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner)
        .mockResolvedValueOnce({ ...owner, isActive: false });
      mockUserRepo.save.mockResolvedValue(true);

      const res = await service.toggleOwnerStatus('o1', { isActive: false });
      expect(res).toBeDefined();
    });

    it('should throw ForbiddenException if Sub-Admin attempts to toggle status of owner in different district with in-district bin', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      const owner = {
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
        smartBins: [{ id: 'b1', district: 'Daun Penh', deletedAt: null }],
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner)
        .mockResolvedValueOnce(owner);

      await expect(
        service.toggleOwnerStatus('o1', { isActive: false }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw NotFoundException if owner not found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.toggleOwnerStatus('none', { isActive: false }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('resetOwnerPassword', () => {
    it('should reset owner password', async () => {
      const owner = { id: 'o1', role: UserRole.OWNER };
      mockUserRepo.findOne.mockResolvedValueOnce(owner);
      mockUserRepo.save.mockResolvedValue(true);
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');

      const res = await service.resetOwnerPassword('o1', {
        newPassword: 'new',
      });
      expect(res).toEqual({ message: 'Owner password reset successfully' });
    });

    it('should throw NotFoundException if owner not found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.resetOwnerPassword('none', { newPassword: 'n' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('assignBinsToOwner', () => {
    it('should assign bins to owner', async () => {
      const owner = { id: 'o1', name: 'Owner', role: UserRole.OWNER };
      mockUserRepo.findOne.mockResolvedValueOnce(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([{ id: 'b1', ownerId: null }]);
      mockBinRepo.save.mockResolvedValueOnce(true);

      jest.spyOn(service, 'findOwnerById').mockResolvedValueOnce({
        id: 'o1',
        smartBins: [{ id: 'b1' } as any],
      } as any);

      const res = await service.assignBinsToOwner('o1', { binIds: ['b1'] });
      expect(res.assignedCount).toBe(1);
      expect(mockBinRepo.save).toHaveBeenCalled();
    });

    it('should throw NotFoundException if owner does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.assignBinsToOwner('none', { binIds: ['b1'] }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException if one or more bin IDs are missing', async () => {
      const owner = { id: 'o1', role: UserRole.OWNER };
      mockUserRepo.findOne.mockResolvedValueOnce(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([]); // 0 found vs 1 requested

      await expect(
        service.assignBinsToOwner('o1', { binIds: ['b1'] }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow Sub-Admin to assign bins within their designated district', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner',
        role: UserRole.OWNER,
        district: 'Daun Penh',
      };
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne.mockResolvedValue(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([
        { id: 'b1', district: 'Daun Penh', locationName: 'Central Market' },
      ]);
      mockBinRepo.save.mockResolvedValueOnce(true);
      jest.spyOn(service, 'findOwnerById').mockResolvedValueOnce({
        id: 'o1',
        smartBins: [{ id: 'b1' } as any],
      } as any);

      const res = await service.assignBinsToOwner(
        'o1',
        { binIds: ['b1'] },
        subAdmin,
      );
      expect(res.assignedCount).toBe(1);
      expect(mockBinRepo.save).toHaveBeenCalled();
    });

    it('should throw ForbiddenException if Sub-Admin attempts to assign bins to owner outside their designated district', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
      };
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne.mockResolvedValue(owner);

      await expect(
        service.assignBinsToOwner('o1', { binIds: ['b1'] }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if Sub-Admin attempts to assign bin outside their designated district', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner',
        role: UserRole.OWNER,
        district: 'Daun Penh',
      };
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne.mockResolvedValue(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([
        { id: 'b1', district: 'Chamkar Mon', locationName: 'Boeung Keng Kang' },
      ]);

      await expect(
        service.assignBinsToOwner('o1', { binIds: ['b1'] }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should throw ForbiddenException if Sub-Admin attempts to assign bin with substring matching district', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner',
        role: UserRole.OWNER,
        district: 'Mean Chey',
      };
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Mean Chey',
      };
      mockUserRepo.findOne.mockResolvedValue(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([
        {
          id: 'b1',
          district: 'Stueng Mean Chey',
          locationName: 'Stueng Market',
        },
      ]);

      await expect(
        service.assignBinsToOwner('o1', { binIds: ['b1'] }, subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow Super-Admin to assign bins regardless of district', async () => {
      const owner = { id: 'o1', name: 'Owner', role: UserRole.OWNER };
      const superAdmin = {
        userId: 'super1',
        email: 'super@test.com',
        role: UserRole.SUPER_ADMIN,
        district: 'Daun Penh',
      };
      mockUserRepo.findOne.mockResolvedValueOnce(owner);
      mockBinRepo.findBy.mockResolvedValueOnce([
        { id: 'b1', district: 'Chamkar Mon', locationName: 'Boeung Keng Kang' },
      ]);
      mockBinRepo.save.mockResolvedValueOnce(true);
      jest.spyOn(service, 'findOwnerById').mockResolvedValueOnce({
        id: 'o1',
        smartBins: [{ id: 'b1' } as any],
      } as any);

      const res = await service.assignBinsToOwner(
        'o1',
        { binIds: ['b1'] },
        superAdmin,
      );
      expect(res.assignedCount).toBe(1);
      expect(mockBinRepo.save).toHaveBeenCalled();
    });
  });

  describe('deleteOwner', () => {
    it('should delete owner when no bins assigned', async () => {
      mockUserRepo.manager.transaction.mockImplementation(async (cb: any) => {
        const tx = {
          count: jest.fn().mockResolvedValue(0),
          remove: jest.fn().mockResolvedValue(true),
        };
        mockUserRepo.findOne.mockResolvedValue({
          id: 'o1',
          name: 'Owner 1',
          role: UserRole.OWNER,
        });
        return cb(tx);
      });

      const res = await service.deleteOwner('o1');
      expect(res).toEqual({
        message: 'Owner account "Owner 1" deleted successfully',
      });
    });

    it('should throw NotFoundException if owner not found in transaction', async () => {
      mockUserRepo.manager.transaction.mockImplementation(async (cb: any) => {
        mockUserRepo.findOne.mockResolvedValue(null);
        return cb({});
      });

      await expect(service.deleteOwner('none')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should throw BadRequestException if owner has assigned bins', async () => {
      mockUserRepo.manager.transaction.mockImplementation(async (cb: any) => {
        const tx = {
          count: jest.fn().mockResolvedValue(3),
        };
        mockUserRepo.findOne.mockResolvedValue({
          id: 'o1',
          name: 'Owner 1',
          role: UserRole.OWNER,
        });
        return cb(tx);
      });

      await expect(service.deleteOwner('o1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw ForbiddenException if Sub-Admin attempts to delete owner in different district with in-district bin', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      const owner = {
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
        smartBins: [{ id: 'b1', district: 'Daun Penh', deletedAt: null }],
      };
      mockUserRepo.manager.transaction.mockImplementation(async (cb: any) => {
        mockUserRepo.findOne
          .mockResolvedValueOnce(owner)
          .mockResolvedValueOnce(owner);
        return cb({ count: jest.fn().mockResolvedValue(0) });
      });

      await expect(service.deleteOwner('o1', subAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('updateUser', () => {
    it('should update user fields including district and location (Super Admin workflow)', async () => {
      const user = {
        id: 'u1',
        name: 'Old Name',
        email: 'old@example.com',
        role: UserRole.OWNER,
        district: 'Daun Penh',
        location: 'Old Loc',
        isActive: true,
      };

      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce(null) // conflict check for new email
        .mockResolvedValueOnce({
          ...user,
          name: 'New Name',
          email: 'new@example.com',
          district: 'Toul Kork',
          location: 'New Loc',
          isActive: false,
        });

      mockUserRepo.save.mockResolvedValue(true);

      const res = await service.updateUser(
        'u1',
        {
          name: 'New Name',
          email: 'new@example.com',
          district: 'Toul Kork',
          location: 'New Loc',
          isActive: false,
        },
        'admin-caller',
      );

      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'New Name',
          email: 'new@example.com',
          district: 'Toul Kork',
          location: 'New Loc',
          isActive: false,
        }),
      );
      expect(res).toBeDefined();
    });

    it('should throw BadRequestException when user tries to deactivate their own account', async () => {
      const user = {
        id: 'u1',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      };

      mockUserRepo.findOne.mockResolvedValueOnce({ ...user });

      await expect(
        service.updateUser('u1', { isActive: false }, 'u1'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException when deactivating the last active Super Admin', async () => {
      const user = {
        id: 'u1',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      };

      mockUserRepo.findOne.mockResolvedValueOnce({ ...user });
      mockUserQueryBuilder.getMany.mockResolvedValueOnce([{ ...user }]);

      await expect(
        service.updateUser('u1', { isActive: false }, 'other-admin'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should allow deactivating a Super Admin when other active Super Admins exist', async () => {
      const user = {
        id: 'u1',
        name: 'Admin 1',
        email: 'admin1@example.com',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      };
      const otherAdmin = {
        id: 'u2',
        name: 'Admin 2',
        email: 'admin2@example.com',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      };

      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({
          ...user,
          isActive: false,
        });
      mockUserQueryBuilder.getMany.mockResolvedValueOnce([
        { ...user },
        { ...otherAdmin },
      ]);
      mockUserRepo.save.mockResolvedValue(true);

      const res = await service.updateUser(
        'u1',
        { isActive: false },
        'other-admin',
      );

      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          isActive: false,
        }),
      );
      expect(res).toBeDefined();
    });

    it('should throw NotFoundException if user to update does not exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(
        service.updateUser('none', { name: 'Test' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw ConflictException if new email is in use by another user', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce({ id: 'u1', email: 'u1@example.com' })
        .mockResolvedValueOnce({ id: 'u2', email: 'taken@example.com' });

      await expect(
        service.updateUser('u1', { email: 'taken@example.com' }),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('deleteUser', () => {
    it('should delete a user successfully', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'u2',
        name: 'Tech User',
        role: UserRole.TECHNICIAN,
      });
      mockUserRepo.remove.mockResolvedValue(true);

      const res = await service.deleteUser('u2', 'superadmin-id');
      expect(res).toEqual({
        message: 'User account "Tech User" deleted successfully',
      });
      expect(mockUserRepo.remove).toHaveBeenCalled();
    });

    it('should throw BadRequestException when user tries to delete their own account', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'u1',
        role: UserRole.SUPER_ADMIN,
      });

      await expect(service.deleteUser('u1', 'u1')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException when deleting the last Super Admin', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'u1',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      });
      mockUserQueryBuilder.getMany.mockResolvedValueOnce([
        { id: 'u1', role: UserRole.SUPER_ADMIN, isActive: true },
      ]);

      await expect(service.deleteUser('u1', 'other-admin')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should throw BadRequestException when deleting the last active Super Admin while inactive Super Admins exist', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'u1',
        role: UserRole.SUPER_ADMIN,
        isActive: true,
      });
      mockUserQueryBuilder.getMany.mockResolvedValueOnce([
        { id: 'u1', role: UserRole.SUPER_ADMIN, isActive: true },
        { id: 'u2', role: UserRole.SUPER_ADMIN, isActive: false },
      ]);

      await expect(service.deleteUser('u1', 'other-admin')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should allow deleting an inactive Super Admin when one active Super Admin remains', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'u2',
        name: 'Inactive Admin',
        role: UserRole.SUPER_ADMIN,
        isActive: false,
      });
      mockUserQueryBuilder.getMany.mockResolvedValueOnce([
        { id: 'u1', role: UserRole.SUPER_ADMIN, isActive: true },
        { id: 'u2', role: UserRole.SUPER_ADMIN, isActive: false },
      ]);
      mockUserRepo.remove.mockResolvedValue(true);

      const res = await service.deleteUser('u2', 'other-admin');
      expect(res).toEqual({
        message: 'User account "Inactive Admin" deleted successfully',
      });
      expect(mockUserRepo.remove).toHaveBeenCalled();
    });

    it('should throw NotFoundException if user not found', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.deleteUser('none')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ---------------------------------------------------------------------------
  // Extra branch coverage for optional-field / null-fallback paths
  // ---------------------------------------------------------------------------
  describe('optional-field handling', () => {
    it('createOwner() as Super Admin defaults location and district to null when omitted', async () => {
      mockUserRepo.findOne
        .mockResolvedValueOnce(null) // email not taken
        .mockResolvedValueOnce({ id: 'o9', role: UserRole.OWNER }); // findOne tail
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      mockUserRepo.create.mockImplementation((v: any) => v);
      mockUserRepo.save.mockResolvedValue({ id: 'o9' });

      await service.createOwner({
        name: '  Nameless  ',
        email: 'X@Example.com',
        password: 'pass',
      });

      expect(mockUserRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Nameless',
          email: 'x@example.com',
          phone: null,
          avatar_url: null,
          location: null,
          district: null,
        }),
      );
    });

    it('createOwner() as Sub-Admin pins the new owner to the Sub-Admin district', async () => {
      const subAdmin = {
        userId: 'sub1',
        email: 'sub@test.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      };
      const owner = { id: 'o8', role: UserRole.OWNER, district: 'Daun Penh' };
      mockUserRepo.findOne
        .mockResolvedValueOnce(null) // email not taken
        .mockResolvedValueOnce(owner) // findOne tail
        .mockResolvedValueOnce(owner); // isUserInSubAdminDistrict lookup
      (bcrypt.hash as jest.Mock).mockResolvedValue('hashed');
      mockUserRepo.create.mockImplementation((v: any) => v);
      mockUserRepo.save.mockResolvedValue(owner);

      await service.createOwner(
        {
          name: 'O',
          email: 'o8@test.com',
          password: 'p',
          district: 'Daun Penh',
        },
        subAdmin,
      );

      expect(mockUserRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          district: 'Daun Penh',
          location: 'Daun Penh',
        }),
      );
    });

    it('updateOwner() as Super Admin clears phone/avatar when passed empty values', async () => {
      const owner = {
        id: 'o1',
        role: UserRole.OWNER,
        email: 'o1@test.com',
        phone: '123',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce(owner)
        .mockResolvedValueOnce({ ...owner });
      mockUserRepo.save.mockResolvedValue(true);

      await service.updateOwner('o1', {
        name: '  Trimmed  ',
        phone: '',
        avatar_url: '',
      });

      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Trimmed',
          phone: null,
          avatar_url: null,
        }),
      );
    });

    it('updateUser() as Super Admin nulls location/district and keeps an active account active', async () => {
      const user = {
        id: 'u1',
        name: 'Old',
        email: 'old@example.com',
        role: UserRole.OWNER,
        district: 'Daun Penh',
        location: 'Old Loc',
        isActive: true,
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({ ...user });
      mockUserRepo.save.mockResolvedValue(true);

      await service.updateUser('u1', {
        phone: '',
        location: '',
        district: '',
        isActive: true,
      });

      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          phone: null,
          location: null,
          district: null,
          isActive: true,
        }),
      );
    });
  });

  describe('uploadAvatar()', () => {
    const origEnv = process.env.APP_PUBLIC_URL;
    afterEach(() => {
      process.env.APP_PUBLIC_URL = origEnv;
      jest.restoreAllMocks();
    });

    it('throws BadRequestException if file has no path', async () => {
      await expect(service.uploadAvatar('u1', {} as any)).rejects.toThrow(
        new BadRequestException('Avatar file is required'),
      );
    });

    it('throws BadRequestException if mimetype is not allowed and removes file', async () => {
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const file = {
        path: '/tmp/test.pdf',
        mimetype: 'application/pdf',
        size: 100,
      } as any;

      await expect(service.uploadAvatar('u1', file)).rejects.toThrow(
        new BadRequestException(
          'Only JPEG, PNG, WebP, or GIF images are allowed',
        ),
      );
      expect(unlinkSpy).toHaveBeenCalledWith('/tmp/test.pdf');
    });

    it('throws BadRequestException if file size exceeds 2MB', async () => {
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const file = {
        path: '/tmp/big.png',
        mimetype: 'image/png',
        size: 3 * 1024 * 1024,
      } as any;

      await expect(service.uploadAvatar('u1', file)).rejects.toThrow(
        new BadRequestException('Avatar must be 2MB or smaller'),
      );
      expect(unlinkSpy).toHaveBeenCalledWith('/tmp/big.png');
    });

    it('throws BadRequestException if magic bytes do not match supported images', async () => {
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf.fill(0);
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      const file = {
        path: '/tmp/fake.png',
        mimetype: 'image/png',
        size: 1024,
      } as any;

      await expect(service.uploadAvatar('u1', file)).rejects.toThrow(
        new BadRequestException(
          'File content is not a valid JPEG, PNG, WebP, or GIF image',
        ),
      );
      expect(unlinkSpy).toHaveBeenCalledWith('/tmp/fake.png');
    });

    it('successfully uploads JPEG avatar and saves relative URL', async () => {
      jest.spyOn(fs, 'unlink').mockResolvedValue();
      const mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0xff;
          buf[1] = 0xd8;
          buf[2] = 0xff;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      const user = {
        id: 'u1',
        name: 'User 1',
        avatar_url: null,
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({
          ...user,
          avatar_url: '/uploads/avatars/u1-new.jpg',
        });

      const file = {
        path: '/tmp/u1-new.jpg',
        filename: 'u1-new.jpg',
        mimetype: 'image/jpeg',
        size: 1024,
      } as any;

      delete process.env.APP_PUBLIC_URL;
      const res = await service.uploadAvatar('u1', file);
      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          avatar_url: '/uploads/avatars/u1-new.jpg',
        }),
      );
      expect(res.avatar_url).toBe('/uploads/avatars/u1-new.jpg');
    });

    it('successfully uploads PNG with APP_PUBLIC_URL set and cleans up old managed avatar', async () => {
      process.env.APP_PUBLIC_URL = 'https://assets.smartbin.com/';
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0x89;
          buf[1] = 0x50;
          buf[2] = 0x4e;
          buf[3] = 0x47;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      const user = {
        id: 'u1',
        name: 'User 1',
        avatar_url: '/uploads/avatars/u1-old.png',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({
          ...user,
          avatar_url: 'https://assets.smartbin.com/uploads/avatars/u1-new.png',
        });

      const file = {
        path: '/tmp/u1-new.png',
        filename: 'u1-new.png',
        mimetype: 'image/png',
        size: 1024,
      } as any;

      await service.uploadAvatar('u1', file);
      expect(mockUserRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          avatar_url: 'https://assets.smartbin.com/uploads/avatars/u1-new.png',
        }),
      );
      expect(unlinkSpy).toHaveBeenCalledWith(
        expect.stringContaining('u1-old.png'),
      );
    });

    it('successfully uploads GIF and WebP image', async () => {
      delete process.env.APP_PUBLIC_URL;
      jest.spyOn(fs, 'unlink').mockResolvedValue();

      // Test GIF
      let mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0x47;
          buf[1] = 0x49;
          buf[2] = 0x46;
          buf[3] = 0x38;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      const user = {
        id: 'u1',
        name: 'User 1',
        avatar_url: 'https://other.com/avatar.jpg',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({ ...user });

      await service.uploadAvatar('u1', {
        path: '/tmp/u1-anim.gif',
        filename: 'u1-anim.gif',
        mimetype: 'image/gif',
        size: 1024,
      } as any);

      // Test WebP
      mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0x52;
          buf[1] = 0x49;
          buf[2] = 0x46;
          buf[3] = 0x46;
          buf[8] = 0x57;
          buf[9] = 0x45;
          buf[10] = 0x42;
          buf[11] = 0x50;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...user })
        .mockResolvedValueOnce({ ...user });

      await service.uploadAvatar('u1', {
        path: '/tmp/u1.webp',
        filename: 'u1.webp',
        mimetype: 'image/webp',
        size: 1024,
      } as any);
    });

    it('throws NotFoundException if user is not found', async () => {
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0xff;
          buf[1] = 0xd8;
          buf[2] = 0xff;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      mockUserRepo.findOne.mockResolvedValueOnce(null);

      const file = {
        path: '/tmp/u1.jpg',
        filename: 'u1.jpg',
        mimetype: 'image/jpeg',
        size: 1024,
      } as any;

      await expect(service.uploadAvatar('unknown', file)).rejects.toThrow(
        new NotFoundException('User profile not found'),
      );
      expect(unlinkSpy).toHaveBeenCalledWith('/tmp/u1.jpg');
    });

    it('cleans up uploaded file if save fails and rethrows', async () => {
      const unlinkSpy = jest.spyOn(fs, 'unlink').mockResolvedValue();
      const mockHandle = {
        read: jest.fn().mockImplementation((buf: Buffer) => {
          buf[0] = 0xff;
          buf[1] = 0xd8;
          buf[2] = 0xff;
          return Promise.resolve({ bytesRead: 12, buffer: buf });
        }),
        close: jest.fn().mockResolvedValue(undefined),
      };
      jest.spyOn(fs, 'open').mockResolvedValue(mockHandle as any);

      mockUserRepo.findOne.mockResolvedValueOnce({ id: 'u1' });
      mockUserRepo.save.mockRejectedValueOnce(new Error('DB failure'));

      const file = {
        path: '/tmp/u1.jpg',
        filename: 'u1.jpg',
        mimetype: 'image/jpeg',
        size: 1024,
      } as any;

      await expect(service.uploadAvatar('u1', file)).rejects.toThrow(
        'DB failure',
      );
      expect(unlinkSpy).toHaveBeenCalledWith('/tmp/u1.jpg');
    });
  });

  describe('updateUser() and deleteUser() sub-admin and owner branches', () => {
    const subAdmin: RequestUserWithDistrict = {
      userId: 'sub1',
      email: 'sub@example.com',
      role: CommonUserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };

    it('updateUser() throws ForbiddenException if sub-admin tries to modify super_admin or sub_admin', async () => {
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'adm1',
        role: UserRole.SUPER_ADMIN,
      });

      await expect(
        service.updateUser('adm1', { name: 'New' }, 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);

      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'sub2',
        role: UserRole.SUB_ADMIN,
      });

      await expect(
        service.updateUser('sub2', { name: 'New' }, 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('updateUser() throws ForbiddenException if target user is outside sub-admin district', async () => {
      const ownerOutside = {
        id: 'u2',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
      };
      // manager.findOne in updateUser
      mockUserRepo.findOne.mockResolvedValueOnce({ ...ownerOutside });
      // isUserInSubAdminDistrict check (findOne in repository)
      mockUserRepo.findOne.mockResolvedValueOnce({ ...ownerOutside });

      await expect(
        service.updateUser('u2', { name: 'New' }, 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('updateUser() throws ForbiddenException if sub-admin tries to change user district or location out of district', async () => {
      const owner = {
        id: 'o1',
        role: UserRole.OWNER,
        district: 'Daun Penh',
        location: 'Daun Penh',
      };

      // Changing district to Toul Kork
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...owner })
        .mockResolvedValueOnce({ ...owner });
      await expect(
        service.updateUser('o1', { district: 'Toul Kork' }, 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);

      // Changing location to null
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...owner })
        .mockResolvedValueOnce({ ...owner });
      await expect(
        service.updateUser('o1', { location: null as any }, 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);
    });

    it('deleteUser() throws ForbiddenException if sub-admin tries to delete administrator or user outside district', async () => {
      // Trying to delete super admin
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'adm1',
        role: UserRole.SUPER_ADMIN,
      });
      await expect(
        service.deleteUser('adm1', 'sub1', subAdmin),
      ).rejects.toThrow(ForbiddenException);

      // Trying to delete user outside district
      const ownerOutside = {
        id: 'o2',
        role: UserRole.OWNER,
        district: 'Chamkar Mon',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce({ ...ownerOutside })
        .mockResolvedValueOnce({ ...ownerOutside });
      await expect(service.deleteUser('o2', 'sub1', subAdmin)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('deleteUser() throws BadRequestException if owner has assigned bins', async () => {
      const owner = {
        id: 'o1',
        name: 'Owner 1',
        role: UserRole.OWNER,
      };
      mockUserRepo.findOne.mockResolvedValueOnce({ ...owner });
      mockUserRepo.count.mockResolvedValueOnce(3); // assignedBinCount

      await expect(service.deleteUser('o1', 'admin1')).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('dynamic password validation with SystemSettingsService', () => {
    let serviceWithSettings: UserService;
    let mockSettingsService: {
      validatePassword: jest.Mock;
      resetFailedLogins: jest.Mock;
    };

    beforeEach(() => {
      mockSettingsService = {
        validatePassword: jest.fn().mockResolvedValue(undefined),
        resetFailedLogins: jest.fn().mockResolvedValue(undefined),
      };

      serviceWithSettings = new UserService(
        mockUserRepo,
        mockBinRepo as any,
        mockLoginEventRepo as any,
        mockDataSource as any,
        mockSettingsService as any,
      );
    });

    it('create() validates password with settingsService and throws if invalid', async () => {
      mockSettingsService.validatePassword.mockRejectedValueOnce(
        new BadRequestException('Password must be at least 10 characters long'),
      );
      mockUserRepo.findOne.mockResolvedValueOnce(null);

      await expect(
        serviceWithSettings.create({
          name: 'New User',
          email: 'new@example.com',
          password: 'short',
          role: UserRole.OWNER,
        }),
      ).rejects.toThrow('Password must be at least 10 characters long');

      expect(mockSettingsService.validatePassword).toHaveBeenCalledWith(
        'short',
      );
    });

    it('changePassword() validates newPassword and resets failed logins on success', async () => {
      const existingUser = {
        id: 'u1',
        email: 'user@example.com',
        passwordHash: '$2b$10$oldhash',
      };
      const queryBuilder = {
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(existingUser),
      };
      mockUserRepo.createQueryBuilder.mockReturnValueOnce(queryBuilder);

      (bcrypt.compare as jest.Mock)
        .mockResolvedValueOnce(true) // currentPassword match
        .mockResolvedValueOnce(false); // newPassword distinct
      (bcrypt.hash as jest.Mock).mockResolvedValueOnce('$2b$10$newhash');
      mockUserRepo.save.mockResolvedValueOnce({ ...existingUser });

      const result = await serviceWithSettings.changePassword('u1', {
        currentPassword: 'oldpassword',
        newPassword: 'newpassword123!',
      });

      expect(result).toEqual({ message: 'Password changed successfully' });
      expect(mockSettingsService.validatePassword).toHaveBeenCalledWith(
        'newpassword123!',
      );
      expect(mockSettingsService.resetFailedLogins).toHaveBeenCalledWith(
        'user@example.com',
      );
    });

    it('resetOwnerPassword() validates newPassword and resets failed logins on success', async () => {
      const owner = {
        id: 'o1',
        email: 'owner@example.com',
        role: UserRole.OWNER,
        passwordHash: '$2b$10$oldhash',
      };
      mockUserRepo.findOne.mockResolvedValueOnce(owner);
      (bcrypt.hash as jest.Mock).mockResolvedValueOnce('$2b$10$newhash');
      mockUserRepo.save.mockResolvedValueOnce({ ...owner });

      const result = await serviceWithSettings.resetOwnerPassword('o1', {
        newPassword: 'newownerpass123!',
      });

      expect(result).toEqual({ message: 'Owner password reset successfully' });
      expect(mockSettingsService.validatePassword).toHaveBeenCalledWith(
        'newownerpass123!',
      );
      expect(mockSettingsService.resetFailedLogins).toHaveBeenCalledWith(
        'owner@example.com',
      );
    });

    it('createOwner() validates password with settingsService', async () => {
      const dto = {
        name: 'Owner Test',
        email: 'owner-dyn@example.com',
        password: 'relaxedpass',
      };
      mockUserRepo.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'owner-1', ...dto, role: UserRole.OWNER });
      (bcrypt.hash as jest.Mock).mockResolvedValueOnce('$2b$10$hashed');
      mockUserRepo.create.mockReturnValue({ id: 'owner-1', ...dto });
      mockUserRepo.save.mockResolvedValueOnce({ id: 'owner-1', ...dto });

      await serviceWithSettings.createOwner(dto);

      expect(mockSettingsService.validatePassword).toHaveBeenCalledWith(
        'relaxedpass',
      );
    });
  });
});
