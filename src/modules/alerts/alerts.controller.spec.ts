import { Test, TestingModule } from '@nestjs/testing';
import { AlertsController } from './alerts.controller';
import { AlertsService, RequestUser } from './alerts.service';
import { UserRole } from '../users/entities/user.entity';
import { AlertSeverity, AlertType } from './entities/alert.entity';
import { ExportFormat } from './dto/export-alerts.dto';
import { CreateAlertDto } from './dto/create-alert.dto';

describe('AlertsController', () => {
  let controller: AlertsController;
  let service: AlertsService;

  const mockAlertsService = {
    findAll: jest.fn(),
    findUnresolvedForUser: jest.fn(),
    getStats: jest.fn(),
    create: jest.fn(),
    resolve: jest.fn(),
    bulkResolve: jest.fn(),
    acknowledge: jest.fn(),
    batchAcknowledge: jest.fn(),
    exportAlerts: jest.fn(),
  };

  const mockUser: RequestUser = {
    userId: 'admin-uuid',
    email: 'admin@smartbin.gov.kh',
    role: UserRole.SUPER_ADMIN,
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AlertsController],
      providers: [
        {
          provide: AlertsService,
          useValue: mockAlertsService,
        },
      ],
    }).compile();

    controller = module.get<AlertsController>(AlertsController);
    service = module.get<AlertsService>(AlertsService);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call findAll on GET /alerts', async () => {
    mockAlertsService.findAll.mockResolvedValue({ data: [], meta: {} });
    const query = { page: 1, limit: 10 };
    await controller.findAll(query, mockUser);
    expect(service.findAll).toHaveBeenCalledWith(query, mockUser);
  });

  it('should call findAll on GET /alerts with excludeGateways', async () => {
    mockAlertsService.findAll.mockResolvedValue({ data: [], meta: {} });
    const query = { excludeGateways: true };
    await controller.findAll(query, mockUser);
    expect(service.findAll).toHaveBeenCalledWith(query, mockUser);
  });

  it('should call findUnresolved on GET /alerts/unresolved', async () => {
    mockAlertsService.findUnresolvedForUser.mockResolvedValue([]);
    await controller.findUnresolved(mockUser);
    expect(service.findUnresolvedForUser).toHaveBeenCalledWith(mockUser);
  });

  it('should call getStats on GET /alerts/stats', async () => {
    mockAlertsService.getStats.mockResolvedValue({ totalAlerts: 5 });
    const res = await controller.getStats(mockUser);
    expect(res).toEqual({ totalAlerts: 5 });
    expect(service.getStats).toHaveBeenCalledWith(mockUser);
  });

  it('should call exportAlerts on GET /alerts/export and send CSV attachment directly', async () => {
    const mockExport = {
      format: ExportFormat.CSV,
      data: 'col1,col2\nval1,val2',
      filename: 'export.csv',
      contentType: 'text/csv',
      totalCount: 2,
    };
    mockAlertsService.exportAlerts.mockResolvedValue(mockExport);

    const mockRes: any = {
      set: jest.fn(),
      send: jest.fn().mockReturnValue('csv-sent'),
      json: jest.fn(),
    };

    const res = await controller.exportAlerts(
      { format: ExportFormat.CSV },
      mockUser,
      mockRes,
    );
    expect(mockRes.set).toHaveBeenCalledWith({
      'Content-Type': 'text/csv',
      'Content-Disposition': 'attachment; filename="export.csv"',
      'X-Total-Count': '2',
    });
    expect(mockRes.send).toHaveBeenCalledWith('col1,col2\nval1,val2');
    expect(res).toBe('csv-sent');
  });

  it('should call exportAlerts on GET /alerts/export with excludeGateways', async () => {
    mockAlertsService.exportAlerts.mockResolvedValue({
      format: ExportFormat.CSV,
      data: 'col1\nval1',
      filename: 'export.csv',
      contentType: 'text/csv',
      totalCount: 1,
    });

    const mockRes: any = {
      set: jest.fn(),
      send: jest.fn().mockReturnValue('csv-sent'),
      json: jest.fn(),
    };

    await controller.exportAlerts(
      { format: ExportFormat.CSV, excludeGateways: true },
      mockUser,
      mockRes,
    );

    expect(mockAlertsService.exportAlerts).toHaveBeenCalledWith(
      { format: ExportFormat.CSV, excludeGateways: true },
      mockUser,
    );
  });

  it('should call exportAlerts on GET /alerts/export and send JSON data directly', async () => {
    const mockAlerts = [{ id: 'alert-1' }];
    const mockExport = {
      format: ExportFormat.JSON,
      data: mockAlerts,
      filename: 'export.json',
      contentType: 'application/json',
      totalCount: 1,
    };
    mockAlertsService.exportAlerts.mockResolvedValue(mockExport);

    const mockRes: any = {
      set: jest.fn(),
      send: jest.fn(),
      json: jest.fn().mockReturnValue('json-sent'),
    };

    const res = await controller.exportAlerts(
      { format: ExportFormat.JSON },
      mockUser,
      mockRes,
    );
    expect(mockRes.set).toHaveBeenCalledWith({
      'Content-Type': 'application/json',
      'Content-Disposition': 'attachment; filename="export.json"',
      'X-Total-Count': '1',
    });
    expect(mockRes.json).toHaveBeenCalledWith(mockAlerts);
    expect(res).toBe('json-sent');
  });

  it('should call create on POST /alerts', async () => {
    const dto: CreateAlertDto = {
      binId: 'bin-uuid',
      type: AlertType.DAMAGE_REPORTED,
      severity: AlertSeverity.CRITICAL,
      message: 'Bin door broken',
    };
    mockAlertsService.create.mockResolvedValue(dto);

    const res = await controller.create(dto, mockUser);
    expect(res).toEqual(dto);
    expect(service.create).toHaveBeenCalledWith(dto, mockUser);
  });

  it('should call bulkResolve on PATCH /alerts/bulk-resolve', async () => {
    const dto = { alertIds: ['alert-1'] };
    mockAlertsService.bulkResolve.mockResolvedValue({ resolvedCount: 1 });

    const res = await controller.bulkResolve(dto, mockUser);
    expect(res).toEqual({ resolvedCount: 1 });
    expect(service.bulkResolve).toHaveBeenCalledWith(dto, mockUser);
  });

  it('should call resolve on PATCH /alerts/:id/resolve', async () => {
    mockAlertsService.resolve.mockResolvedValue({
      id: 'alert-1',
      isResolved: true,
    });

    const res = await controller.resolve(
      'alert-1',
      { resolutionNotes: 'done' },
      mockUser,
    );
    expect(res).toEqual({ id: 'alert-1', isResolved: true });
    expect(service.resolve).toHaveBeenCalledWith('alert-1', mockUser, {
      resolutionNotes: 'done',
    });
  });

  it('should call acknowledge on POST /alerts/:id/ack', async () => {
    mockAlertsService.acknowledge.mockResolvedValue({
      id: 'alert-1',
      isResolved: false,
    });

    const res = await controller.acknowledge('alert-1', mockUser, {
      note: 'Investigating',
    });
    expect(res).toEqual({ id: 'alert-1', isResolved: false });
    expect(service.acknowledge).toHaveBeenCalledWith('alert-1', mockUser, {
      note: 'Investigating',
    });
  });

  it('should call batchAcknowledge on POST /alerts/batch-ack', async () => {
    mockAlertsService.batchAcknowledge.mockResolvedValue({
      count: 2,
      message: 'Successfully acknowledged 2 alert(s).',
    });

    const res = await controller.batchAcknowledge(
      { ids: ['alert-1', 'alert-2'] },
      mockUser,
    );
    expect(res).toEqual({
      count: 2,
      message: 'Successfully acknowledged 2 alert(s).',
    });
    expect(service.batchAcknowledge).toHaveBeenCalledWith(
      { ids: ['alert-1', 'alert-2'] },
      mockUser,
    );
  });
});
