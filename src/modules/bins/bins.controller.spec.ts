import { Test, TestingModule } from '@nestjs/testing';
import { BinsController } from './bins.controller';
import { BinsService } from './bins.service';
import { CreateBinDto } from './dto/create-bin.dto';
import { BinStatusEnum } from './entities/bin-status.entity';
import { UserRole } from '../users/entities/user.entity';

describe('BinsController', () => {
  let controller: BinsController;
  let service: {
    getStatsForUser: jest.Mock;
    findAllForUser: jest.Mock;
    findOneForUser: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    updateStatus: jest.Mock;
    assignOwner: jest.Mock;
    remove: jest.Mock;
  };

  const mockUser = {
    userId: 'user-1',
    role: UserRole.SUPER_ADMIN,
    email: 'admin@test.com',
  };

  beforeEach(async () => {
    service = {
      getStatsForUser: jest.fn(),
      findAllForUser: jest.fn(),
      findOneForUser: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateStatus: jest.fn(),
      assignOwner: jest.fn(),
      remove: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BinsController],
      providers: [{ provide: BinsService, useValue: service }],
    }).compile();

    controller = module.get<BinsController>(BinsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('getStats() should delegate to service', async () => {
    service.getStatsForUser.mockResolvedValue({ total: 10 } as any);
    const res = await controller.getStats(mockUser);
    expect(service.getStatsForUser).toHaveBeenCalledWith(mockUser, undefined);
    expect(res).toEqual({ total: 10 });
  });

  it('getStats() should delegate to service with district', async () => {
    service.getStatsForUser.mockResolvedValue({ total: 5 } as any);
    const res = await controller.getStats(mockUser, 'Daun Penh');
    expect(service.getStatsForUser).toHaveBeenCalledWith(mockUser, 'Daun Penh');
    expect(res).toEqual({ total: 5 });
  });

  it('findAll() should delegate to service', async () => {
    service.findAllForUser.mockResolvedValue([]);
    const query = {};
    const res = await controller.findAll(mockUser, query);
    expect(service.findAllForUser).toHaveBeenCalledWith(mockUser, query);
    expect(res).toEqual([]);
  });

  it('findOne() should delegate to service', async () => {
    service.findOneForUser.mockResolvedValue({ id: 'b1' } as any);
    const res = await controller.findOne('b1', mockUser);
    expect(service.findOneForUser).toHaveBeenCalledWith('b1', mockUser);
    expect(res).toEqual({ id: 'b1' });
  });

  it('create() should delegate to service', async () => {
    const dto: CreateBinDto = {
      name: 'Bin 1',
      deviceEui: 'EUI1',
      ownerId: 'owner-1',
    };
    service.create.mockResolvedValue({ id: 'b1', ...dto } as any);
    const res = await controller.create(dto, mockUser);
    expect(service.create).toHaveBeenCalledWith(dto, mockUser);
    expect(res).toHaveProperty('id', 'b1');
  });

  it('update() should delegate to service', async () => {
    const dto = { name: 'Bin Updated' };
    service.update.mockResolvedValue({ id: 'b1', ...dto } as any);
    const res = await controller.update('b1', dto, mockUser);
    expect(service.update).toHaveBeenCalledWith('b1', dto, mockUser);
    expect(res).toHaveProperty('name', 'Bin Updated');
  });

  it('updateStatus() should delegate to service', async () => {
    const dto = { status: BinStatusEnum.OFFLINE };
    service.updateStatus.mockResolvedValue({
      id: 'b1',
      status: BinStatusEnum.OFFLINE,
    } as any);
    const res = await controller.updateStatus('b1', dto, mockUser);
    expect(service.updateStatus).toHaveBeenCalledWith(
      'b1',
      dto.status,
      mockUser,
    );
    expect(res).toHaveProperty('status', BinStatusEnum.OFFLINE);
  });

  it('assignOwner() should delegate to service', async () => {
    const dto = { ownerId: 'owner-1' };
    service.assignOwner.mockResolvedValue({
      id: 'b1',
      ownerId: 'owner-1',
    } as any);
    const res = await controller.assignOwner('b1', dto, mockUser);
    expect(service.assignOwner).toHaveBeenCalledWith(
      'b1',
      dto.ownerId,
      mockUser,
    );
    expect(res).toHaveProperty('ownerId', 'owner-1');
  });

  it('remove() should delegate to service', async () => {
    service.remove.mockResolvedValue(undefined as any);
    await controller.remove('b1', mockUser);
    expect(service.remove).toHaveBeenCalledWith('b1', mockUser);
  });
});
