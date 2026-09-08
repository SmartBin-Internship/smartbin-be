import { Test, TestingModule } from '@nestjs/testing';
import { CollectorsController } from './collectors.controller';
import { CollectorsService } from './collectors.service';
import { CreateCollectionLogDto } from './dto/create-collection-log.dto';
import { UserRole } from '../users/entities/user.entity';

describe('CollectorsController', () => {
  let controller: CollectorsController;
  let collectorsService: {
    createCollector: jest.Mock;
    findAllCollectors: jest.Mock;
    findAllCollectionLogs: jest.Mock;
    createCollectionLog: jest.Mock;
    findCollectorById: jest.Mock;
    updateCollector: jest.Mock;
    deleteCollector: jest.Mock;
  };

  beforeEach(async () => {
    collectorsService = {
      createCollector: jest.fn(),
      findAllCollectors: jest.fn(),
      findAllCollectionLogs: jest.fn(),
      createCollectionLog: jest.fn(),
      findCollectorById: jest.fn(),
      updateCollector: jest.fn(),
      deleteCollector: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CollectorsController],
      providers: [{ provide: CollectorsService, useValue: collectorsService }],
    }).compile();

    controller = module.get<CollectorsController>(CollectorsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  const mockAdminUser = {
    userId: 'admin-1',
    email: 'admin@smartbin.io',
    role: UserRole.SUPER_ADMIN,
  };

  it('createCollector() should delegate to service', async () => {
    const dto = { name: 'C', email: 'c@test.com', password: '123' };
    collectorsService.createCollector.mockResolvedValue({
      id: '1',
      ...dto,
    } as any);
    const res = await controller.createCollector(dto, mockAdminUser);
    expect(collectorsService.createCollector).toHaveBeenCalledWith(
      dto,
      mockAdminUser,
    );
    expect(res).toHaveProperty('id', '1');
  });

  it('findAllCollectors() should handle boolean parse of isActive', async () => {
    collectorsService.findAllCollectors.mockResolvedValue([]);
    await controller.findAllCollectors(mockAdminUser, 'search', 'true');
    expect(collectorsService.findAllCollectors).toHaveBeenCalledWith(
      'search',
      true,
      mockAdminUser,
    );

    await controller.findAllCollectors(mockAdminUser, undefined, undefined);
    expect(collectorsService.findAllCollectors).toHaveBeenCalledWith(
      undefined,
      undefined,
      mockAdminUser,
    );
  });

  it('findAllCollectionLogs() should scope by collector or owner role', async () => {
    collectorsService.findAllCollectionLogs.mockResolvedValue([]);

    const collectorUser = {
      userId: 'user-1',
      email: 'c@smartbin.io',
      role: UserRole.COLLECTOR,
    };
    await controller.findAllCollectionLogs(collectorUser, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith(
      { collectorId: 'user-1' },
      collectorUser,
    );

    const ownerUser = {
      userId: 'owner-1',
      email: 'o@smartbin.io',
      role: UserRole.OWNER,
    };
    await controller.findAllCollectionLogs(ownerUser, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith(
      { ownerId: 'owner-1' },
      ownerUser,
    );

    const adminUser = {
      userId: 'admin-1',
      email: 'a@smartbin.io',
      role: UserRole.SUPER_ADMIN,
    };
    await controller.findAllCollectionLogs(adminUser, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith(
      {},
      adminUser,
    );
  });

  it('createCollectionLog() should delegate to service', async () => {
    const dto: CreateCollectionLogDto = {
      binId: 'b1',
      fillLevelBefore: 85,
    };
    const collectorUser = {
      userId: 'c1',
      email: 'c@smartbin.io',
      role: UserRole.COLLECTOR,
    };
    collectorsService.createCollectionLog.mockResolvedValue({
      id: 'log-1',
    } as any);
    const res = await controller.createCollectionLog(collectorUser, dto);
    expect(collectorsService.createCollectionLog).toHaveBeenCalledWith(
      collectorUser,
      dto,
    );
    expect(res).toEqual({ id: 'log-1' });
  });

  it('findCollectorById() should delegate to service', async () => {
    collectorsService.findCollectorById.mockResolvedValue({ id: 'c1' } as any);
    const res = await controller.findCollectorById('c1', mockAdminUser);
    expect(collectorsService.findCollectorById).toHaveBeenCalledWith(
      'c1',
      mockAdminUser,
    );
    expect(res).toEqual({ id: 'c1' });
  });

  it('updateCollector() should delegate to service', async () => {
    const dto = { name: 'Updated' };
    collectorsService.updateCollector.mockResolvedValue({
      id: 'c1',
      ...dto,
    } as any);
    const res = await controller.updateCollector('c1', dto, mockAdminUser);
    expect(collectorsService.updateCollector).toHaveBeenCalledWith(
      'c1',
      dto,
      mockAdminUser,
    );
    expect(res).toHaveProperty('name', 'Updated');
  });

  it('deleteCollector() should delegate to service', async () => {
    collectorsService.deleteCollector.mockResolvedValue({ message: 'deleted' });
    const res = await controller.deleteCollector('c1', mockAdminUser);
    expect(collectorsService.deleteCollector).toHaveBeenCalledWith(
      'c1',
      mockAdminUser,
    );
    expect(res).toEqual({ message: 'deleted' });
  });
});
