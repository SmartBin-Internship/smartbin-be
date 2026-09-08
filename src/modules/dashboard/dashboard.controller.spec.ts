import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService, RequestUser } from './dashboard.service';
import { UserRole } from '../users/entities/user.entity';

describe('DashboardController', () => {
  let controller: DashboardController;
  let service: {
    getStats: jest.Mock;
    getMapBins: jest.Mock;
    getActiveAlerts: jest.Mock;
    getRecentActivities: jest.Mock;
    getAnalytics: jest.Mock;
  };

  const mockUser: RequestUser = {
    userId: 'user-1',
    role: UserRole.SUPER_ADMIN,
    email: 'admin@smartbin.io',
  };

  beforeEach(async () => {
    service = {
      getStats: jest.fn(),
      getMapBins: jest.fn(),
      getActiveAlerts: jest.fn(),
      getRecentActivities: jest.fn(),
      getAnalytics: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [{ provide: DashboardService, useValue: service }],
    }).compile();

    controller = module.get<DashboardController>(DashboardController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('getStats() should delegate to service with user', async () => {
    service.getStats.mockResolvedValue({ totalBins: 10 } as any);
    const res = await controller.getStats(mockUser);
    expect(service.getStats).toHaveBeenCalledWith(mockUser);
    expect(res).toEqual({ totalBins: 10 });
  });

  it('getMapBins() should delegate to service with user', async () => {
    service.getMapBins.mockResolvedValue([]);
    const res = await controller.getMapBins(mockUser);
    expect(service.getMapBins).toHaveBeenCalledWith(mockUser);
    expect(res).toEqual([]);
  });

  it('getActiveAlerts() should parse limit correctly or default to 10 with user', async () => {
    service.getActiveAlerts.mockResolvedValue([]);
    await controller.getActiveAlerts(undefined, mockUser);
    expect(service.getActiveAlerts).toHaveBeenCalledWith(10, mockUser);

    await controller.getActiveAlerts('25', mockUser);
    expect(service.getActiveAlerts).toHaveBeenCalledWith(25, mockUser);
  });

  it('getActiveAlerts() should throw BadRequestException on invalid limit', async () => {
    await expect(controller.getActiveAlerts('abc', mockUser)).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.getActiveAlerts('0', mockUser)).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.getActiveAlerts('101', mockUser)).rejects.toThrow(
      BadRequestException,
    );
  });

  it('getRecentActivities() should parse limit correctly or default to 10 with user', async () => {
    service.getRecentActivities.mockResolvedValue([]);
    await controller.getRecentActivities('5', mockUser);
    expect(service.getRecentActivities).toHaveBeenCalledWith(5, mockUser);
  });

  it('getAnalytics() should delegate to service with user', async () => {
    service.getAnalytics.mockResolvedValue({ fillTrends: [] } as any);
    const res = await controller.getAnalytics(undefined, mockUser);
    expect(service.getAnalytics).toHaveBeenCalledWith(undefined, mockUser);
    expect(res).toEqual({ fillTrends: [] });
  });
});
