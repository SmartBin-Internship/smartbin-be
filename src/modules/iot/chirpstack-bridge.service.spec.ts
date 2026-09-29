import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { ChirpstackBridgeService } from './chirpstack-bridge.service';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';

describe('ChirpstackBridgeService', () => {
  let service: ChirpstackBridgeService;

  const mockGateway = {
    id: 'gw-1',
    eui: 'ac1f09fffe262e9d',
    name: 'RAK Gateway',
    district: 'Sen Sok',
    isOnline: false,
    lastSeenAt: null,
  };

  const mockGatewayRepo = {
    find: jest.fn().mockResolvedValue([mockGateway]),
    save: jest.fn().mockImplementation((gw) => Promise.resolve(gw)),
  };

  const mockConfigService = {
    get: jest.fn<any, [string]>((key: string): any => {
      if (key === 'CHIRPSTACK_SERVER_HOST') return 'lora-dev.saatwash.com';
      if (key === 'CHIRPSTACK_API_TOKEN') return 'mock-token-123';
      if (key === 'GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') return 3600;
      return undefined;
    }),
  };

  const mockWebsocketService = {
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackBridgeService,
        { provide: getRepositoryToken(Gateway), useValue: mockGatewayRepo },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: WebsocketService, useValue: mockWebsocketService },
      ],
    }).compile();

    service = module.get<ChirpstackBridgeService>(ChirpstackBridgeService);
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  describe('onApplicationBootstrap & onModuleDestroy', () => {
    it('should schedule sync timer when host and token are present', () => {
      service.onApplicationBootstrap();
      expect(service['syncTimer']).toBeDefined();
    });

    it('should clear timer on destroy', () => {
      service.onApplicationBootstrap();
      service.onModuleDestroy();
      expect(service['syncTimer']).toBeNull();
    });
  });

  describe('syncAllGateways', () => {
    it('should update gateway when ChirpStack returns valid status', async () => {
      const liveDate = new Date();
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce({
        gatewayId: 'ac1f09fffe262e9d',
        name: 'RAK Gateway',
        lastSeenAt: liveDate,
        isOnline: true,
      });

      const result = await service.syncAllGateways();

      expect(result.synced).toBe(1);
      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          isOnline: true,
          lastSeenAt: liveDate,
        }),
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({ eui: 'ac1f09fffe262e9d', isOnline: true }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Sen Sok',
        'gateway:updated',
        expect.any(Object),
      );
    });

    it('should update gateway GPS coordinates when returned by ChirpStack', async () => {
      const liveDate = new Date();
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce({
        gatewayId: 'ac1f09fffe262e9d',
        name: 'RAK Gateway',
        lastSeenAt: liveDate,
        isOnline: true,
        latitude: 11.56724,
        longitude: 104.85713,
        altitude: -35,
      });

      const result = await service.syncAllGateways();

      expect(result.synced).toBe(1);
      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          latitude: 11.56724,
          longitude: 104.85713,
        }),
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({
          eui: 'ac1f09fffe262e9d',
          latitude: 11.56724,
          longitude: 104.85713,
        }),
      );
    });

    it('should return empty result if no credentials configured', async () => {
      mockConfigService.get.mockReturnValue(undefined);

      const result = await service.syncAllGateways();

      expect(result.total).toBe(0);
      expect(result.synced).toBe(0);
    });
  });

  describe('getHeartbeatTimeoutMs', () => {
    it('should use shared helper and return default 15 minutes (900,000 ms) when unconfigured', () => {
      mockConfigService.get.mockReturnValue(undefined);
      const originalEnv = process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS;
      delete process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS;
      delete process.env.GATEWAY_HEARTBEAT_TIMEOUT;

      try {
        expect((service as any).getHeartbeatTimeoutMs()).toBe(15 * 60 * 1000);
      } finally {
        if (originalEnv !== undefined) {
          process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = originalEnv;
        }
      }
    });

    it('should respect configured GATEWAY_HEARTBEAT_TIMEOUT_SECONDS', () => {
      mockConfigService.get.mockImplementation((key: string): any => {
        if (key === 'GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') return 600;
        return undefined;
      });

      expect((service as any).getHeartbeatTimeoutMs()).toBe(600 * 1000);
    });
  });
});
