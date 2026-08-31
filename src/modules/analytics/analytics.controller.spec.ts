import { Test, TestingModule } from '@nestjs/testing';
import { StreamableFile } from '@nestjs/common';
import { Readable } from 'stream';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService, RequestUser } from './analytics.service';
import { DateRange, AnalyticsFilterDto } from './dto/analytics-filter.dto';
import { ExportFormat, ExportReportDto } from './dto/export-report.dto';
import { UserRole } from '../users/entities/user.entity';

describe('AnalyticsController', () => {
  let controller: AnalyticsController;
  let service: jest.Mocked<Partial<AnalyticsService>>;

  const mockUser: RequestUser = {
    userId: '11111111-1111-1111-1111-111111111111',
    email: 'owner@smartbin.io',
    role: UserRole.OWNER,
  };

  beforeEach(async () => {
    service = {
      getPlatformStats: jest.fn(),
      getDeviceUsage: jest.fn(),
      getOwnerAnalytics: jest.fn(),
      getPlatformPerformance: jest.fn(),
      getKpiSummary: jest.fn(),
      getWeeklyTrends: jest.fn(),
      getDistrictAnalytics: jest.fn(),
      exportReport: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AnalyticsController],
      providers: [
        {
          provide: AnalyticsService,
          useValue: service,
        },
      ],
    }).compile();

    controller = module.get<AnalyticsController>(AnalyticsController);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getPlatformStats', () => {
    it('should delegate to service.getPlatformStats with user context', async () => {
      const mockResult: any = { smartBins: { total: 10 } };
      (service.getPlatformStats as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = { range: DateRange.SEVEN_DAYS };
      const result = await controller.getPlatformStats(filter, mockUser);

      expect(service.getPlatformStats).toHaveBeenCalledWith(filter, mockUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getDeviceUsage', () => {
    it('should delegate to service.getDeviceUsage with user context', async () => {
      const mockResult: any = { smartBins: { fillLevelDistribution: {} } };
      (service.getDeviceUsage as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = { range: DateRange.THIRTY_DAYS };
      const result = await controller.getDeviceUsage(filter, mockUser);

      expect(service.getDeviceUsage).toHaveBeenCalledWith(filter, mockUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getOwnerAnalytics', () => {
    it('should delegate to service.getOwnerAnalytics with user context', async () => {
      const mockResult: any = { summary: { totalOwners: 5 }, owners: [] };
      (service.getOwnerAnalytics as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = { district: 'Daun Penh' };
      const result = await controller.getOwnerAnalytics(filter, mockUser);

      expect(service.getOwnerAnalytics).toHaveBeenCalledWith(filter, mockUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getPlatformPerformance', () => {
    it('should delegate to service.getPlatformPerformance with user context', async () => {
      const mockResult: any = { overflowPrevention: {}, responseTime: {} };
      (service.getPlatformPerformance as jest.Mock).mockResolvedValue(
        mockResult,
      );

      const filter: AnalyticsFilterDto = { range: DateRange.NINETY_DAYS };
      const result = await controller.getPlatformPerformance(filter, mockUser);

      expect(service.getPlatformPerformance).toHaveBeenCalledWith(
        filter,
        mockUser,
      );
      expect(result).toEqual(mockResult);
    });
  });

  describe('getKpis', () => {
    it('should delegate to service.getKpiSummary with user context', async () => {
      const mockResult: any = { wasteCollected: '10 Tons' };
      (service.getKpiSummary as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = { range: DateRange.SEVEN_DAYS };
      const result = await controller.getKpis(filter, mockUser);

      expect(service.getKpiSummary).toHaveBeenCalledWith(filter, mockUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getTrends', () => {
    it('should delegate to service.getWeeklyTrends with user context', async () => {
      const mockResult: any = [{ day: 'Mon', fillLevel: 50 }];
      (service.getWeeklyTrends as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = { range: DateRange.SEVEN_DAYS };
      const result = await controller.getTrends(filter, mockUser);

      expect(service.getWeeklyTrends).toHaveBeenCalledWith(filter, mockUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getDistrictAnalytics', () => {
    it('should delegate to service.getDistrictAnalytics with user context', async () => {
      const mockResult: any = [{ district: 'Central', totalBins: 10 }];
      (service.getDistrictAnalytics as jest.Mock).mockResolvedValue(mockResult);

      const filter: AnalyticsFilterDto = {};
      const result = await controller.getDistrictAnalytics(filter, mockUser);

      expect(service.getDistrictAnalytics).toHaveBeenCalledWith(
        filter,
        mockUser,
      );
      expect(result).toEqual(mockResult);
    });
  });

  describe('exportReport', () => {
    it('should configure response headers and return StreamableFile with user context', async () => {
      const mockStream = Readable.from(['csv,content']);
      (service.exportReport as jest.Mock).mockResolvedValue({
        stream: mockStream,
        filename: 'report.csv',
        contentType: 'text/csv; charset=utf-8',
      });

      const mockRes: any = {
        set: jest.fn(),
      };

      const exportDto: ExportReportDto = {
        range: DateRange.SEVEN_DAYS,
        format: ExportFormat.CSV,
      };

      const result = await controller.exportReport(
        exportDto,
        mockRes,
        mockUser,
      );

      expect(service.exportReport).toHaveBeenCalledWith(
        exportDto,
        ExportFormat.CSV,
        mockUser,
      );
      expect(mockRes.set).toHaveBeenCalledWith({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="report.csv"',
      });
      expect(result).toBeInstanceOf(StreamableFile);
    });
  });
});
