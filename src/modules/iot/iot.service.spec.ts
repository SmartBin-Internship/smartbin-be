import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IotService } from './iot.service';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { Alert, AlertType } from '../alerts/entities/alert.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';

describe('IotService', () => {
  let service: IotService;

  const mockBinQb = {
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
  };

  const mockBinRepo = {
    createQueryBuilder: jest.fn().mockReturnValue(mockBinQb),
    findOne: jest.fn(),
  };

  const mockStatusRepo = {
    findOne: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
  };

  const mockReadingRepo = {
    insert: jest.fn(),
    findOne: jest.fn(),
  };

  const mockAlertRepo = {
    find: jest.fn(),
  };

  const mockGatewayRepo = {
    findOne: jest.fn(),
  };

  const mockWebsocketService = {
    emitToOwner: jest.fn(),
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
  };

  // Mock transaction manager
  const mockManagerAlertQb = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
    getMany: jest.fn().mockResolvedValue([]),
  };

  const mockManagerGwUpdateQb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const mockManager = {
    insert: jest.fn().mockResolvedValue({ identifiers: [{ id: 'new-id' }] }),
    findOne: jest.fn(),
    create: jest.fn((entity, data) => data),
    save: jest.fn((entity) => Promise.resolve(entity)),
    createQueryBuilder: jest.fn((entity) => {
      if (entity === Gateway) return mockManagerGwUpdateQb;
      return mockManagerAlertQb;
    }),
  };

  const mockDataSource = {
    transaction: jest.fn(async (cb) => cb(mockManager)),
  };

  const mockConfigService = {
    get: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockReadingRepo.findOne.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IotService,
        { provide: getRepositoryToken(SmartBin), useValue: mockBinRepo },
        { provide: getRepositoryToken(BinStatus), useValue: mockStatusRepo },
        {
          provide: getRepositoryToken(SensorReading),
          useValue: mockReadingRepo,
        },
        { provide: getRepositoryToken(Alert), useValue: mockAlertRepo },
        { provide: getRepositoryToken(Gateway), useValue: mockGatewayRepo },
        { provide: DataSource, useValue: mockDataSource },
        { provide: WebsocketService, useValue: mockWebsocketService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<IotService>(IotService);
  });

  describe('handleChirpstackEvent', () => {
    it('should ignore payload without devEui', async () => {
      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '' },
      });

      expect(result.status).toBe('ignored');
      expect(result.reason).toContain('Missing devEui');
    });

    it('should return ignored when bin is not found for devEui', async () => {
      mockBinQb.getOne.mockResolvedValueOnce(null);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
      });

      expect(result.status).toBe('ignored');
      expect(result.reason).toContain('not found');
      expect(result.devEui).toBe('0102030405060708');
    });

    it('should process uplink successfully and update status to AVAILABLE', async () => {
      const mockBin = {
        id: 'bin-123',
        name: 'Central Park Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: 'owner-1',
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: {
          fillLevel: 55,
          battery: 88,
        },
        rxInfo: [{ gatewayId: 'gw-eui-01', rssi: -75, snr: 8.5 }],
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.AVAILABLE);
      expect(result.bin?.fillLevelPct).toBe(55);
      expect(mockManager.insert).toHaveBeenCalledWith(
        SensorReading,
        expect.objectContaining({
          binId: 'bin-123',
          fillLevelPct: 55,
          batteryPct: 88,
          rssi: -75,
        }),
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'bin:updated',
        expect.objectContaining({ binId: 'bin-123', fillLevelPct: 55 }),
      );
      expect(mockWebsocketService.emitToOwner).toHaveBeenCalledWith(
        'owner-1',
        'bin:updated',
        expect.any(Object),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Chamkar Mon',
        'bin:updated',
        expect.any(Object),
      );
    });

    it('should transition to WARNING and trigger alert when fill reaches warning threshold', async () => {
      const mockBin = {
        id: 'bin-warning',
        name: 'Market Bin',
        deviceEui: '0102030405060708',
        district: 'Daun Penh',
        ownerId: null,
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 50,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);
      mockManagerAlertQb.getOne.mockResolvedValueOnce(null); // No open alert yet

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 75 },
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.WARNING);
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          binId: 'bin-warning',
          type: AlertType.BIN_WARNING,
        }),
      );
    });

    it('should transition to FULL and supersede prior warning alert', async () => {
      const mockBin = {
        id: 'bin-full',
        name: 'Riverside Bin',
        deviceEui: '0102030405060708',
        district: 'Daun Penh',
        ownerId: null,
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.WARNING,
          fillLevelPct: 75,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);
      const priorWarn = { id: 'warn-1', isResolved: false };
      mockManagerAlertQb.getMany.mockResolvedValueOnce([priorWarn]);
      mockManagerAlertQb.getOne.mockResolvedValueOnce(null); // No open full alert

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fill_level_pct: 95 },
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.FULL);
      expect(priorWarn.isResolved).toBe(true);
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          binId: 'bin-full',
          type: AlertType.BIN_FULL,
        }),
      );
    });

    it('should preserve MAINTENANCE status during uplink', async () => {
      const mockBin = {
        id: 'bin-maint',
        name: 'Repaired Bin',
        deviceEui: '0102030405060708',
        district: 'Tuol Kouk',
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.MAINTENANCE,
          fillLevelPct: 10,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 20 },
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.MAINTENANCE);
    });

    it('should auto-resolve open BIN_OFFLINE alerts and broadcast alert:updated when bin sends telemetry', async () => {
      const mockBin = {
        id: 'bin-recovered',
        name: 'Recovered Bin',
        deviceEui: '0102030405060708',
        district: 'Daun Penh',
        ownerId: 'owner-uuid-1',
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.OFFLINE,
          fillLevelPct: 0,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const openOfflineAlert = {
        id: 'alert-offline-1',
        binId: 'bin-recovered',
        type: AlertType.BIN_OFFLINE,
        severity: 'high',
        message: 'Bin is offline',
        isResolved: false,
      };

      mockManagerAlertQb.getMany
        .mockResolvedValueOnce([]) // capacity alerts
        .mockResolvedValueOnce([openOfflineAlert]); // offline alerts

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 45 },
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.AVAILABLE);
      expect(openOfflineAlert.isResolved).toBe(true);
      expect((openOfflineAlert as any).resolutionNotes).toContain(
        'back online',
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'alert:updated',
        expect.objectContaining({
          id: 'alert-offline-1',
          isResolved: true,
        }),
      );
      expect(mockWebsocketService.emitToOwner).toHaveBeenCalledWith(
        'owner-uuid-1',
        'alert:updated',
        expect.objectContaining({
          id: 'alert-offline-1',
          isResolved: true,
        }),
      );
    });

    it('should trigger BATTERY_LOW alert when battery <= 15%', async () => {
      const mockBin = {
        id: 'bin-batt',
        name: 'Battery Test Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 10,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);
      mockManagerAlertQb.getOne.mockResolvedValueOnce(null); // No existing battery alert

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 10, battery: 12 },
      });

      expect(result.status).toBe('success');
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          binId: 'bin-batt',
          type: AlertType.BATTERY_LOW,
        }),
      );
    });

    it('should decode base64 fallback payload when object has no fillLevel', async () => {
      const mockBin = {
        id: 'bin-b64',
        name: 'Base64 Bin',
        deviceEui: '0102030405060708',
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 0,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      // Base64 of bytes [50, 90] (50% fill, 90% battery) -> 'Mlo='
      const b64 = Buffer.from([50, 90]).toString('base64');

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        data: b64,
      });

      expect(result.status).toBe('success');
      expect(result.bin?.fillLevelPct).toBe(50);
      expect(result.bin?.batteryPct).toBe(90);
    });

    it('should update every valid receiving gateway and pick the strongest signal for multi-gateway uplink', async () => {
      const mockBin = {
        id: 'bin-multi-gw',
        name: 'Multi Gateway Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading under lock
      mockManager.findOne.mockResolvedValueOnce({
        id: 'gw-1',
        eui: 'gw-eui-01',
        isOnline: true,
      }); // GW 1
      mockManager.findOne.mockResolvedValueOnce({
        id: 'gw-2',
        eui: 'gw-eui-02',
        isOnline: true,
      }); // GW 2

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 45 },
        rxInfo: [
          { gatewayId: 'gw-eui-01', rssi: -90, snr: 5.0 }, // weaker
          { gatewayId: 'gw-eui-02', rssi: -65, snr: 12.0 }, // stronger
        ],
      });

      expect(result.status).toBe('success');
      // Strongest signal metrics (-65 dBm) should be selected for the sensor reading
      expect(mockManager.insert).toHaveBeenCalledWith(
        SensorReading,
        expect.objectContaining({ rssi: -65, snr: 12.0 }),
      );
      // Both gateways should be updated in the database
      expect(mockManagerGwUpdateQb.execute).toHaveBeenCalledTimes(2);
    });

    it('should handle device join event and activate offline bin', async () => {
      const mockBin = {
        id: 'bin-join',
        name: 'Offline Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        status: {
          status: BinStatusEnum.OFFLINE,
          fillLevelPct: 30,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);

      const result = await service.handleChirpstackEvent('join', {
        deviceInfo: { devEui: '0102030405060708' },
      });

      expect(result.status).toBe('success');
      expect(result.event).toBe('join');
      expect(mockBin.status.status).toBe(BinStatusEnum.AVAILABLE);
      expect(mockStatusRepo.save).toHaveBeenCalled();
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'bin:updated',
        expect.objectContaining({ status: BinStatusEnum.AVAILABLE }),
      );
    });

    it('should acknowledge unknown events gracefully without crashing', async () => {
      const result = await service.handleChirpstackEvent('ack', {
        deviceInfo: { devEui: '0102030405060708' },
      });

      expect(result.status).toBe('acknowledged');
      expect(result.event).toBe('ack');
    });

    it('should throttle rapid uplink sensor reading if within 5-minute window while updating live status', async () => {
      const mockBin = {
        id: 'bin-throttled',
        name: 'Throttled Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 15 * 1000), // 15 seconds ago (< 300s)
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 42 },
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      expect(result.message).toContain('sensor reading throttled');
      // SensorReading history record is NOT inserted because < 5 minutes
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
      // But live status is saved/updated
      expect(mockManager.save).toHaveBeenCalled();
    });

    it('should bypass sensor reading throttle when fill level jumps significantly (>= 10% delta)', async () => {
      const mockBin = {
        id: 'bin-bypass-delta',
        name: 'Delta Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 15 * 1000), // 15 seconds ago (< 300s)
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 65 }, // Jump of +25% (>= 10%)
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(true);
      expect(result.bin?.fillLevelPct).toBe(65);
      expect(mockManager.insert).toHaveBeenCalledWith(
        SensorReading,
        expect.objectContaining({ fillLevelPct: 65 }),
      );
    });

    it('should throttle sensor reading history within 5 minutes when fill level change is below delta bypass threshold (< 10%)', async () => {
      const mockBin = {
        id: 'bin-small-delta',
        name: 'Small Delta Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 15 * 1000), // 15 seconds ago (< 300s)
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 44 }, // Jump of +4% (< 10%)
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      expect(result.bin?.fillLevelPct).toBe(44);
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
    });

    it('should strictly throttle sensor reading history within 5 minutes while still triggering status alerts', async () => {
      const mockBin = {
        id: 'bin-bypass-status',
        name: 'Status Change Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 75,
          recordedAt: new Date(Date.now() - 15 * 1000), // 15 seconds ago
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 82 }, // Status changes to WARNING
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      expect(result.bin?.status).toBe(BinStatusEnum.WARNING);
      // Warning alert is created
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          type: AlertType.BIN_WARNING,
        }),
      );
      // But sensor reading history is not inserted
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
    });

    it('should strictly throttle sensor reading history within 5 minutes while still triggering low battery alert', async () => {
      const mockBin = {
        id: 'bin-bypass-battery',
        name: 'Battery Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 15 * 1000), // 15 seconds ago
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 41, battery: 10 }, // Battery low (<= 15%)
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      // Low battery alert is created
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          type: AlertType.BATTERY_LOW,
        }),
      );
      // But sensor reading history is not inserted
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
    });

    it('should catch sensor reading when 5 minutes (>= 300s) have passed since last reading', async () => {
      const mockBin = {
        id: 'bin-5m-elapsed',
        name: '5m Elapsed Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 310 * 1000), // 310 seconds ago (>= 300s)
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 45 },
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(true);
      expect(result.message).toContain('sensor reading recorded successfully');
      expect(mockManager.insert).toHaveBeenCalledWith(
        SensorReading,
        expect.objectContaining({ fillLevelPct: 45 }),
      );
    });

    it('Finding 1: should create capacity warning alert when bin was already in WARNING status due to inactivity delay', async () => {
      const mockBin = {
        id: 'bin-inactivity-to-capacity',
        name: 'Inactivity Warn Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.WARNING, // previously set to WARNING by inactivity scanner
          fillLevelPct: 30,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);

      // Existing inactivity delay warning alert in DB
      const inactivityAlert = {
        id: 'inact-alert-1',
        binId: mockBin.id,
        type: AlertType.BIN_WARNING,
        message:
          'Bin "Inactivity Warn Bin" has not sent data for over 15 minutes (communication delay).',
        isResolved: false,
      };

      // Step 3 query for prior full alerts returns none
      // Step 3 query for existing capacity BIN_WARNING (excluding 'not sent data') returns null
      mockManagerAlertQb.getOne.mockResolvedValueOnce(null);
      // Step 4b query for offline alerts returns none
      // Step 4c query for inactivity warning returns the inactivityAlert to resolve
      mockManagerAlertQb.getMany
        .mockResolvedValueOnce([]) // priorFullAlerts in step 3
        .mockResolvedValueOnce([]) // openOfflineAlerts in step 4b
        .mockResolvedValueOnce([inactivityAlert]); // openInactivityWarningAlerts in step 4c

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 75 }, // >= warningThreshold 70%
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.WARNING);
      expect(result.bin?.fillLevelPct).toBe(75);

      // Capacity alert is created
      expect(mockManager.insert).toHaveBeenCalledWith(
        Alert,
        expect.objectContaining({
          binId: 'bin-inactivity-to-capacity',
          type: AlertType.BIN_WARNING,
          message: 'Bin "Inactivity Warn Bin" is in WARNING state (75%)',
          isResolved: false,
        }),
      );

      // Inactivity alert is auto-resolved
      expect(inactivityAlert.isResolved).toBe(true);
      expect((inactivityAlert as any).resolutionNotes).toContain(
        'resumed communication',
      );
    });

    it('Finding 2: should update all receiving gateways online when multi-gateway uplink is received', async () => {
      const mockBin = {
        id: 'bin-multi-gw',
        name: 'Multi Gateway Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading under lock

      const gw1 = { id: 'gw-1', eui: 'gw-eui-01', isOnline: true };
      const gw2 = { id: 'gw-2', eui: 'gw-eui-02', isOnline: false };
      mockManager.findOne.mockResolvedValueOnce(gw1).mockResolvedValueOnce(gw2);

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 45 },
        rxInfo: [
          {
            gatewayId: 'gw-eui-01',
            location: { latitude: 11.55, longitude: 104.91 },
          },
          {
            gatewayId: 'gw-eui-02',
            location: { latitude: 11.56, longitude: 104.92 },
          },
        ],
      });

      expect(result.status).toBe('success');
      // Both gateways should have been updated via createQueryBuilder
      expect(mockManagerGwUpdateQb.execute).toHaveBeenCalledTimes(2);
      expect(mockManagerGwUpdateQb.where).toHaveBeenCalledWith(
        'LOWER(eui) = LOWER(:gwEui)',
        { gwEui: 'gw-eui-01' },
      );
      expect(mockManagerGwUpdateQb.where).toHaveBeenCalledWith(
        'LOWER(eui) = LOWER(:gwEui)',
        { gwEui: 'gw-eui-02' },
      );
    });

    it('Finding 2: should resolve gateway and call handleGatewayStatusChange for mixed-case EUI reconnect', async () => {
      const mockBin = {
        id: 'bin-123',
        name: 'Smart Bin 123',
        deviceEui: '0102030405060708',
        district: 'Daun Penh',
        status: {
          id: 'status-123',
          binId: 'bin-123',
          fillLevelPct: 10,
          status: BinStatusEnum.AVAILABLE,
          recordedAt: new Date(Date.now() - 600 * 1000),
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading under lock

      // Stored gateway has uppercase EUI and is currently offline
      const uppercaseGw = {
        id: 'gw-upper-1',
        eui: 'AA555A0000000001',
        isOnline: false,
      };

      // manager.findOne should match uppercase gateway when lowercase EUI is passed via ILike
      mockManager.findOne.mockResolvedValueOnce(uppercaseGw);

      const mockAlertsService = {
        handleGatewayStatusChange: jest.fn().mockResolvedValue(undefined),
      };
      (service as any).alertsService = mockAlertsService;

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 25 },
        rxInfo: [
          {
            gatewayId: 'aa555a0000000001', // Lowercase receiver ID from ChirpStack
          },
        ],
      });

      expect(result.status).toBe('success');
      // Verify findOne was called for Gateway with ILike search
      expect(mockManager.findOne).toHaveBeenCalledWith(
        Gateway,
        expect.objectContaining({
          where: expect.objectContaining({
            eui: expect.anything(),
          }),
        }),
      );
      // Verify reconnect triggers handleGatewayStatusChange to resolve offline alerts
      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'gw-upper-1',
          isOnline: true,
        }),
        true,
      );
    });

    it('Finding 2: should handle concurrent duplicate alert insert gracefully via conflict safety (23505)', async () => {
      const mockBin = {
        id: 'bin-concurrent-full',
        name: 'Concurrent Full Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: 'owner-1',
        warningThreshold: 70,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status);
      mockManagerAlertQb.getOne.mockResolvedValueOnce(null); // findOne saw no alert

      // Simulate concurrent delivery: another process inserted Alert first, throwing 23505
      const err = new Error(
        'duplicate key value violates unique constraint',
      ) as any;
      err.code = '23505';
      mockManager.insert.mockImplementation(async (entity: any) => {
        if (entity === Alert) {
          throw err;
        }
        return { identifiers: [{ id: 'new-id' }] };
      });

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 95 },
      });

      expect(result.status).toBe('success');
      expect(result.bin?.status).toBe(BinStatusEnum.FULL);
      // Websocket alert:created should not be emitted for the duplicate insertion
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalledWith(
        'alert:created',
        expect.anything(),
      );
    });

    it('Finding 1: should enforce deduplication and skip duplicate sensor reading when same deduplicationId is received', async () => {
      const mockBin = {
        id: 'bin-dedup-1',
        name: 'Dedup Bin 1',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      // existingReadingWithDedup found
      mockManager.findOne.mockResolvedValueOnce({
        id: 'reading-1',
        deduplicationId: 'dedup-uuid-123',
      }); // SensorReading dedup check
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading last reading

      const result = await service.handleChirpstackEvent('up', {
        deduplicationId: 'dedup-uuid-123',
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 40 },
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
      expect(mockManager.save).toHaveBeenCalled();
    });

    it('Finding 1: should persist deduplicationId when inserting SensorReading for a new uplink', async () => {
      const mockBin = {
        id: 'bin-dedup-2',
        name: 'Dedup Bin 2',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading dedup check (not found)
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading last reading (not found)

      const result = await service.handleChirpstackEvent('up', {
        deduplicationId: 'new-dedup-456',
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 50 },
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(true);
      expect(mockManager.insert).toHaveBeenCalledWith(
        SensorReading,
        expect.objectContaining({
          binId: 'bin-dedup-2',
          fillLevelPct: 50,
          deduplicationId: 'new-dedup-456',
        }),
      );
    });

    it('Finding 1: should catch and suppress unique constraint violation 23505 on deduplication_id gracefully', async () => {
      const mockBin = {
        id: 'bin-dedup-3',
        name: 'Dedup Bin 3',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      mockManager.findOne.mockResolvedValueOnce(mockBin.status); // BinStatus
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading dedup check (not found)
      mockManager.findOne.mockResolvedValueOnce(null); // SensorReading last reading (not found)

      const err = new Error(
        'duplicate key value violates unique constraint',
      ) as any;
      err.code = '23505';
      mockManager.insert.mockImplementation(async (entity: any) => {
        if (entity === SensorReading) {
          throw err;
        }
        return { identifiers: [{ id: 'new-id' }] };
      });

      const result = await service.handleChirpstackEvent('up', {
        deduplicationId: 'concurrent-dedup-789',
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 50 },
      });

      expect(result.status).toBe('success');
      expect(result.sensorReadingRecorded).toBe(false);
      expect(mockManager.save).toHaveBeenCalled();
    });

    it('Finding 1: should re-evaluate throttle under per-bin lock against latest reading from database', async () => {
      const mockBin = {
        id: 'bin-concurrent-throttle',
        name: 'Concurrent Throttle Bin',
        deviceEui: '0102030405060708',
        district: 'Chamkar Mon',
        ownerId: null,
        warningThreshold: 80,
        criticalThreshold: 90,
        // Initial bin status loaded before transaction has old recordedAt (e.g. 10 mins ago)
        status: {
          status: BinStatusEnum.AVAILABLE,
          fillLevelPct: 40,
          recordedAt: new Date(Date.now() - 600 * 1000),
        },
      };
      mockBinQb.getOne.mockResolvedValueOnce(mockBin);
      // Under the per-bin lock, BinStatus and SensorReading observe recent reading from committed concurrent transaction
      mockManager.findOne.mockResolvedValueOnce({
        status: BinStatusEnum.AVAILABLE,
        fillLevelPct: 40,
        recordedAt: new Date(Date.now() - 20 * 1000), // 20s ago
      }); // BinStatus under lock
      mockManager.findOne.mockResolvedValueOnce({
        id: 'reading-concurrent',
        fillLevelPct: 40,
        recordedAt: new Date(Date.now() - 20 * 1000), // 20s ago
      }); // SensorReading last reading under lock

      const result = await service.handleChirpstackEvent('up', {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 42 }, // Only +2% change (< 10% delta bypass)
      });

      expect(result.status).toBe('success');
      // Throttle evaluated under lock sees the recent reading and suppresses duplicate insertion
      expect(result.sensorReadingRecorded).toBe(false);
      expect(mockManager.insert).not.toHaveBeenCalledWith(
        SensorReading,
        expect.anything(),
      );
      expect(mockManager.save).toHaveBeenCalled();
    });
  });

  describe('verifyApiKey', () => {
    it('should throw UnauthorizedException and fail closed when no machine API key is configured', () => {
      mockConfigService.get.mockReturnValue(undefined);
      const oldCs = process.env.CHIRPSTACK_API_KEY;
      const oldGw = process.env.GATEWAY_API_KEY;
      delete process.env.CHIRPSTACK_API_KEY;
      delete process.env.GATEWAY_API_KEY;

      try {
        expect(() => service.verifyApiKey()).toThrow(UnauthorizedException);
      } finally {
        if (oldCs !== undefined) process.env.CHIRPSTACK_API_KEY = oldCs;
        if (oldGw !== undefined) process.env.GATEWAY_API_KEY = oldGw;
      }
    });

    it('should allow when only GATEWAY_API_KEY is configured and valid x-api-key is provided', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'GATEWAY_API_KEY') return 'gateway-secret-key';
        return undefined;
      });
      expect(() => service.verifyApiKey('gateway-secret-key')).not.toThrow();
    });

    it('should allow when only GATEWAY_API_KEY is configured and valid Authorization Bearer is provided', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'GATEWAY_API_KEY') return 'gateway-secret-key';
        return undefined;
      });
      expect(() =>
        service.verifyApiKey(undefined, 'Bearer gateway-secret-key'),
      ).not.toThrow();
    });

    it('should allow when only CHIRPSTACK_API_KEY is configured and valid x-api-key is provided', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_API_KEY') return 'my-secret-key';
        return undefined;
      });
      expect(() => service.verifyApiKey('my-secret-key')).not.toThrow();
    });

    it('should allow when valid Authorization Bearer token is provided for CHIRPSTACK_API_KEY', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_API_KEY') return 'my-secret-key';
        return undefined;
      });
      expect(() =>
        service.verifyApiKey(undefined, 'Bearer my-secret-key'),
      ).not.toThrow();
    });

    it('should allow either key when both CHIRPSTACK_API_KEY and GATEWAY_API_KEY are configured', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_API_KEY') return 'cs-key';
        if (key === 'GATEWAY_API_KEY') return 'gw-key';
        return undefined;
      });
      expect(() => service.verifyApiKey('cs-key')).not.toThrow();
      expect(() => service.verifyApiKey('gw-key')).not.toThrow();
    });

    it('should throw UnauthorizedException when key is configured but header is missing', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'GATEWAY_API_KEY') return 'my-secret-key';
        return undefined;
      });
      expect(() => service.verifyApiKey()).toThrow(UnauthorizedException);
    });

    it('should throw UnauthorizedException when key is configured and mismatch', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'GATEWAY_API_KEY') return 'my-secret-key';
        return undefined;
      });
      expect(() => service.verifyApiKey('wrong-key')).toThrow(
        UnauthorizedException,
      );
    });
  });
});
