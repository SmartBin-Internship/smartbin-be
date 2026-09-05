import { Test, TestingModule } from '@nestjs/testing';
import { MaintenanceRequestsController } from './maintenance-requests.controller';
import { MaintenanceRequestsService } from './maintenance-requests.service';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { MaintenanceIssueType } from './entities/maintenance-request.entity';
import { UserRole } from '../../common/enums/role.enum';

describe('MaintenanceRequestsController', () => {
  let controller: MaintenanceRequestsController;
  let service: {
    create: jest.Mock;
    findAll: jest.Mock;
    findOne: jest.Mock;
    update: jest.Mock;
  };

  beforeEach(async () => {
    service = {
      create: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      update: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [MaintenanceRequestsController],
      providers: [{ provide: MaintenanceRequestsService, useValue: service }],
    }).compile();

    controller = module.get<MaintenanceRequestsController>(
      MaintenanceRequestsController,
    );
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('create() should delegate to service', async () => {
    const dto: CreateMaintenanceRequestDto = {
      binId: 'b1',
      issueType: MaintenanceIssueType.OTHER,
      description: 'broken',
    };
    service.create.mockResolvedValue({ id: 'r1', ...dto } as any);
    const res = await controller.create('owner-1', dto);
    expect(service.create).toHaveBeenCalledWith('owner-1', dto);
    expect(res).toHaveProperty('id', 'r1');
  });

  it('findAll() should delegate to service', async () => {
    service.findAll.mockResolvedValue([]);
    const user = { userId: 'u1', role: UserRole.OWNER };
    const query = {};
    const res = await controller.findAll(query, user);
    expect(service.findAll).toHaveBeenCalledWith(query, user);
    expect(res).toEqual([]);
  });

  it('findOne() should delegate to service', async () => {
    service.findOne.mockResolvedValue({ id: 'r1' } as any);
    const user = { userId: 'u1', role: UserRole.OWNER };
    const res = await controller.findOne('r1', user);
    expect(service.findOne).toHaveBeenCalledWith('r1', user);
    expect(res).toEqual({ id: 'r1' });
  });

  it('update() should delegate to service', async () => {
    const dto = { description: 'Updated' };
    const user = { userId: 'u1', role: UserRole.SUPER_ADMIN };
    service.update.mockResolvedValue({ id: 'r1', ...dto } as any);
    const res = await controller.update('r1', dto, user);
    expect(service.update).toHaveBeenCalledWith('r1', dto, user);
    expect(res).toHaveProperty('id', 'r1');
  });
});
