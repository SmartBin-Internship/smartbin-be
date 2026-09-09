import { Test, TestingModule } from '@nestjs/testing';
import { Response } from 'express';
import { ActivityLogsController } from './activity-logs.controller';
import { ActivityLogsService, RequestUser } from './activity-logs.service';
import { UserRole } from '../users/entities/user.entity';
import { ExportFormat } from './dto/export-activity-logs.dto';

describe('ActivityLogsController', () => {
  let controller: ActivityLogsController;
  let service: ActivityLogsService;

  const mockService = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    getStats: jest.fn(),
    exportLogs: jest.fn(),
  };

  const adminUser: RequestUser = {
    userId: 'admin-uuid',
    email: 'admin@smartbin.com',
    role: UserRole.SUPER_ADMIN,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ActivityLogsController],
      providers: [
        {
          provide: ActivityLogsService,
          useValue: mockService,
        },
      ],
    }).compile();

    controller = module.get<ActivityLogsController>(ActivityLogsController);
    service = module.get<ActivityLogsService>(ActivityLogsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  describe('findAll', () => {
    it('should call service.findAll with query and user', async () => {
      const mockResult = {
        data: [],
        meta: { total: 0, page: 1, limit: 20, totalPages: 1 },
      };
      mockService.findAll.mockResolvedValue(mockResult);

      const query = { page: 1, limit: 20 };
      const result = await controller.findAll(query, adminUser);

      expect(service.findAll).toHaveBeenCalledWith(query, adminUser);
      expect(result).toEqual(mockResult);
    });
  });

  describe('getStats', () => {
    it('should call service.getStats with user', async () => {
      const mockStats = {
        totalLogs: 10,
        successfulLogs: 10,
        failedLogs: 0,
        logsToday: 2,
        byResource: {},
        byAction: {},
      };
      mockService.getStats.mockResolvedValue(mockStats);

      const result = await controller.getStats(adminUser);
      expect(service.getStats).toHaveBeenCalledWith(adminUser);
      expect(result).toEqual(mockStats);
    });
  });

  describe('findOne', () => {
    it('should call service.findOne with id and user', async () => {
      const mockLog = { id: 'log-1', action: 'CREATE' };
      mockService.findOne.mockResolvedValue(mockLog);

      const result = await controller.findOne('log-1', adminUser);
      expect(service.findOne).toHaveBeenCalledWith('log-1', adminUser);
      expect(result).toEqual(mockLog);
    });
  });

  describe('exportLogs', () => {
    let mockResponse: Partial<Response>;

    beforeEach(() => {
      mockResponse = {
        set: jest.fn(),
        json: jest.fn(),
        send: jest.fn(),
      };
    });

    it('should export CSV data and set response headers', async () => {
      const exportResult = {
        format: ExportFormat.CSV,
        data: 'id,action\n1,CREATE',
        filename: 'export.csv',
        contentType: 'text/csv',
        totalCount: 1,
      };
      mockService.exportLogs.mockResolvedValue(exportResult);

      await controller.exportLogs(
        { format: ExportFormat.CSV },
        adminUser,
        mockResponse as Response,
      );

      expect(mockResponse.set).toHaveBeenCalledWith({
        'Content-Type': 'text/csv',
        'Content-Disposition': 'attachment; filename="export.csv"',
        'X-Total-Count': '1',
      });
      expect(mockResponse.send).toHaveBeenCalledWith(exportResult.data);
    });

    it('should export JSON data and set response headers', async () => {
      const exportResult = {
        format: ExportFormat.JSON,
        data: [{ id: '1', action: 'CREATE' }],
        filename: 'export.json',
        contentType: 'application/json',
        totalCount: 1,
      };
      mockService.exportLogs.mockResolvedValue(exportResult);

      await controller.exportLogs(
        { format: ExportFormat.JSON },
        adminUser,
        mockResponse as Response,
      );

      expect(mockResponse.set).toHaveBeenCalledWith({
        'Content-Type': 'application/json',
        'Content-Disposition': 'attachment; filename="export.json"',
        'X-Total-Count': '1',
      });
      expect(mockResponse.json).toHaveBeenCalledWith(exportResult.data);
    });
  });
});
