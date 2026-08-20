import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { UserService } from './users.service';
import { User, UserRole } from './entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';

jest.mock('bcrypt');

describe('UserService', () => {
  let service: UserService;

  const mockUserQueryBuilder = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
    getOne: jest.fn(),
  };

  const mockUserRepo = {
    findOne: jest.fn(),
    find: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    remove: jest.fn(),
    createQueryBuilder: jest.fn().mockReturnValue(mockUserQueryBuilder),
    manager: {
      transaction: jest.fn(),
    },
  };

  const mockBinRepo = {
    findBy: jest.fn(),
    save: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUserRepo.createQueryBuilder.mockReturnValue(mockUserQueryBuilder);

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
  });

  describe('findAll', () => {
    it('should return list of users', async () => {
      mockUserRepo.find.mockResolvedValue([{ id: '1' }]);
      const result = await service.findAll();
      expect(result).toEqual([{ id: '1' }]);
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
    });
  });

  describe('findOwnerById', () => {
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
  });
});
