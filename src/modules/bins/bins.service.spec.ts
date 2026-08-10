import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { BadRequestException } from '@nestjs/common';
import { BinsService } from './bins.service';
import { SmartBin } from './entities/bin.entity';
import { User, UserRole } from '../users/entities/user.entity';

describe('BinsService', () => {
  let service: BinsService;

  const mockBinRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    find: jest.fn(),
    softDelete: jest.fn(),
  };

  const mockUserRepo = {
    findOne: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BinsService,
        { provide: getRepositoryToken(SmartBin), useValue: mockBinRepo },
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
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

    it('should successfully create a bin when owner has OWNER role', async () => {
      mockUserRepo.findOne.mockResolvedValue({
        id: 'owner-uuid-1',
        role: UserRole.OWNER,
      });
      mockBinRepo.findOne.mockResolvedValue(null);
      mockBinRepo.create.mockImplementation(
        (dto: Partial<SmartBin>) => dto as SmartBin,
      );
      mockBinRepo.save.mockResolvedValue({
        id: 'bin-uuid-1',
        ...createDto,
        warningThreshold: 80,
        criticalThreshold: 90,
      });

      const result = await service.create(createDto);

      expect(mockUserRepo.findOne).toHaveBeenCalledWith({
        where: { id: 'owner-uuid-1' },
      });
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
  });
});
