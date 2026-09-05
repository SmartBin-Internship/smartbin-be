import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GatewaysController } from './gateways.controller';
import { GatewaysService } from './gateways.service';
import { CreateGatewayDto } from './dto/create-gateway.dto';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { UserRole } from '../users/entities/user.entity';

describe('GatewaysController', () => {
  let controller: GatewaysController;
  let service: {
    create: jest.Mock;
    getStats: jest.Mock;
    findAll: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
    remove: jest.Mock;
    assignBins: jest.Mock;
    unassignBin: jest.Mock;
    recordHeartbeat: jest.Mock;
    updateStatus: jest.Mock;
  };

  const mockUser = {
    userId: 'user-1',
    role: UserRole.SUPER_ADMIN,
    email: 'admin@test.com',
  };

  beforeEach(async () => {
    service = {
      create: jest.fn(),
      getStats: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
      remove: jest.fn(),
      assignBins: jest.fn(),
      unassignBin: jest.fn(),
      recordHeartbeat: jest.fn(),
      updateStatus: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [GatewaysController],
      providers: [
        { provide: GatewaysService, useValue: service },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockReturnValue('test-api-key'),
          },
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(ApiKeyGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<GatewaysController>(GatewaysController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('create() should delegate to service', async () => {
    const dto: CreateGatewayDto = {
      name: 'GW 1',
      eui: 'EUI1',
    };
    service.create.mockResolvedValue({ id: 'gw-1', ...dto } as any);
    const res = await controller.create(dto, mockUser);
    expect(service.create).toHaveBeenCalledWith(dto, mockUser);
    expect(res).toHaveProperty('id', 'gw-1');
  });

  it('getStats() should delegate to service', async () => {
    service.getStats.mockResolvedValue({ total: 5 } as any);
    const res = await controller.getStats(mockUser);
    expect(service.getStats).toHaveBeenCalledWith(mockUser, undefined);
    expect(res).toEqual({ total: 5 });
  });

  it('findAll() should delegate to service', async () => {
    service.findAll.mockResolvedValue([]);
    const query = {};
    const res = await controller.findAll(mockUser, query);
    expect(service.findAll).toHaveBeenCalledWith(query, mockUser);
    expect(res).toEqual([]);
  });

  it('findOne() should delegate to service', async () => {
    service.findOne.mockResolvedValue({ id: 'gw-1' } as any);
    const res = await controller.findOne('gw-1', mockUser);
    expect(service.findOne).toHaveBeenCalledWith('gw-1', mockUser);
    expect(res).toEqual({ id: 'gw-1' });
  });

  it('update() should delegate to service', async () => {
    const dto = { name: 'GW Updated' };
    service.update.mockResolvedValue({ id: 'gw-1', ...dto } as any);
    const res = await controller.update('gw-1', dto, mockUser);
    expect(service.update).toHaveBeenCalledWith('gw-1', dto, mockUser);
    expect(res).toHaveProperty('name', 'GW Updated');
  });

  it('remove() should delegate to service', async () => {
    service.remove.mockResolvedValue(undefined as any);
    await controller.remove('gw-1', mockUser);
    expect(service.remove).toHaveBeenCalledWith('gw-1', mockUser);
  });

  it('assignBins() should delegate to service', async () => {
    const dto = { binIds: ['bin-1'] };
    service.assignBins.mockResolvedValue({ id: 'gw-1' } as any);
    const res = await controller.assignBins('gw-1', dto, mockUser);
    expect(service.assignBins).toHaveBeenCalledWith(
      'gw-1',
      dto.binIds,
      mockUser,
    );
    expect(res).toEqual({ id: 'gw-1' });
  });

  it('unassignBin() should delegate to service', async () => {
    service.unassignBin.mockResolvedValue({ id: 'gw-1' } as any);
    const res = await controller.unassignBin('gw-1', 'bin-1', mockUser);
    expect(service.unassignBin).toHaveBeenCalledWith('gw-1', 'bin-1', mockUser);
    expect(res).toEqual({ id: 'gw-1' });
  });

  it('heartbeatGeneral() should record heartbeat by EUI or throw if missing', async () => {
    service.recordHeartbeat.mockResolvedValue({ id: 'gw-1' } as any);
    const res = await controller.heartbeatGeneral({ eui: 'EUI1' });
    expect(service.recordHeartbeat).toHaveBeenCalledWith(
      'EUI1',
      { eui: 'EUI1' },
      'eui',
    );
    expect(res).toEqual({ id: 'gw-1' });

    expect(() => controller.heartbeatGeneral({ eui: '' })).toThrow(
      BadRequestException,
    );
  });

  it('heartbeat() should record heartbeat by ID', async () => {
    service.recordHeartbeat.mockResolvedValue({ id: 'gw-1' } as any);
    const res = await controller.heartbeat('gw-1', { eui: 'EUI1' });
    expect(service.recordHeartbeat).toHaveBeenCalledWith(
      'gw-1',
      { eui: 'EUI1' },
      'id',
    );
    expect(res).toEqual({ id: 'gw-1' });
  });

  it('updateStatus() should delegate to service', async () => {
    service.updateStatus.mockResolvedValue({
      id: 'gw-1',
      isOnline: true,
    } as any);
    const res = await controller.updateStatus(
      'gw-1',
      { isOnline: true },
      mockUser,
    );
    expect(service.updateStatus).toHaveBeenCalledWith('gw-1', true, mockUser);
    expect(res).toHaveProperty('isOnline', true);
  });
});
