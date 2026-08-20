import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

describe('DashboardController', () => {
  let controller: DashboardController;
  let service: {
    getStats: jest.Mock;
    getMapBins: jest.Mock;
    getActiveAlerts: jest.Mock;
    getRecentActivities: jest.Mock;
    getAnalytics: jest.Mock;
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

  it('getStats() should delegate to service', async () => {
    service.getStats.mockResolvedValue({ totalBins: 10 } as any);
    const res = await controller.getStats();
    expect(service.getStats).toHaveBeenCalled();
    expect(res).toEqual({ totalBins: 10 });
  });

  it('getMapBins() should delegate to service', async () => {
    service.getMapBins.mockResolvedValue([]);
    const res = await controller.getMapBins();
    expect(service.getMapBins).toHaveBeenCalled();
    expect(res).toEqual([]);
  });

  it('getActiveAlerts() should parse limit correctly or default to 10', async () => {
    service.getActiveAlerts.mockResolvedValue([]);
    await controller.getActiveAlerts();
    expect(service.getActiveAlerts).toHaveBeenCalledWith(10);

    await controller.getActiveAlerts('25');
    expect(service.getActiveAlerts).toHaveBeenCalledWith(25);
  });

  it('getActiveAlerts() should throw BadRequestException on invalid limit', async () => {
    await expect(controller.getActiveAlerts('abc')).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.getActiveAlerts('0')).rejects.toThrow(
      BadRequestException,
    );
    await expect(controller.getActiveAlerts('101')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('getRecentActivities() should parse limit correctly or default to 10', async () => {
    service.getRecentActivities.mockResolvedValue([]);
    await controller.getRecentActivities('5');
    expect(service.getRecentActivities).toHaveBeenCalledWith(5);
  });

  it('getAnalytics() should delegate to service', async () => {
    service.getAnalytics.mockResolvedValue({ fillTrends: [] } as any);
    const res = await controller.getAnalytics();
    expect(service.getAnalytics).toHaveBeenCalled();
    expect(res).toEqual({ fillTrends: [] });
  });
});
