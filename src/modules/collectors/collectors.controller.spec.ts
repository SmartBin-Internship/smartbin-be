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

  it('createCollector() should delegate to service', async () => {
    const dto = { name: 'C', email: 'c@test.com', password: '123' };
    collectorsService.createCollector.mockResolvedValue({
      id: '1',
      ...dto,
    } as any);
    const res = await controller.createCollector(dto);
    expect(collectorsService.createCollector).toHaveBeenCalledWith(dto);
    expect(res).toHaveProperty('id', '1');
  });

  it('findAllCollectors() should handle boolean parse of isActive', async () => {
    collectorsService.findAllCollectors.mockResolvedValue([]);
    await controller.findAllCollectors('search', 'true');
    expect(collectorsService.findAllCollectors).toHaveBeenCalledWith(
      'search',
      true,
    );

    await controller.findAllCollectors(undefined, undefined);
    expect(collectorsService.findAllCollectors).toHaveBeenCalledWith(
      undefined,
      undefined,
    );
  });

  it('findAllCollectionLogs() should scope by collector or owner role', async () => {
    collectorsService.findAllCollectionLogs.mockResolvedValue([]);

    await controller.findAllCollectionLogs('user-1', UserRole.COLLECTOR, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith({
      collectorId: 'user-1',
    });

    await controller.findAllCollectionLogs('owner-1', UserRole.OWNER, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith({
      ownerId: 'owner-1',
    });

    await controller.findAllCollectionLogs('admin-1', UserRole.SUPER_ADMIN, {});
    expect(collectorsService.findAllCollectionLogs).toHaveBeenCalledWith({});
  });

  it('createCollectionLog() should delegate to service', async () => {
    const dto: CreateCollectionLogDto = {
      binId: 'b1',
      fillLevelBefore: 85,
    };
    collectorsService.createCollectionLog.mockResolvedValue({
      id: 'log-1',
    } as any);
    const res = await controller.createCollectionLog('c1', dto);
    expect(collectorsService.createCollectionLog).toHaveBeenCalledWith(
      'c1',
      dto,
    );
    expect(res).toEqual({ id: 'log-1' });
  });

  it('findCollectorById() should delegate to service', async () => {
    collectorsService.findCollectorById.mockResolvedValue({ id: 'c1' } as any);
    const res = await controller.findCollectorById('c1');
    expect(collectorsService.findCollectorById).toHaveBeenCalledWith('c1');
    expect(res).toEqual({ id: 'c1' });
  });

  it('updateCollector() should delegate to service', async () => {
    const dto = { name: 'Updated' };
    collectorsService.updateCollector.mockResolvedValue({
      id: 'c1',
      ...dto,
    } as any);
    const res = await controller.updateCollector('c1', dto);
    expect(collectorsService.updateCollector).toHaveBeenCalledWith('c1', dto);
    expect(res).toHaveProperty('name', 'Updated');
  });

  it('deleteCollector() should delegate to service', async () => {
    collectorsService.deleteCollector.mockResolvedValue({ message: 'deleted' });
    const res = await controller.deleteCollector('c1');
    expect(collectorsService.deleteCollector).toHaveBeenCalledWith('c1');
    expect(res).toEqual({ message: 'deleted' });
  });
});
