import { EventEmitter } from 'events';
import * as https from 'https';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import {
  ChirpstackBridgeService,
  ChirpStackGatewayStatus,
  RequestUser,
} from './chirpstack-bridge.service';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';
import { AlertsService } from '../alerts/alerts.service';
import { UserRole } from '../users/entities/user.entity';

jest.mock('https', () => ({ request: jest.fn() }));

const mockHttpsRequest = https.request as unknown as jest.Mock;

// --- Minimal protobuf encoders for building fake ChirpStack responses ---

function varint(value: number): Buffer {
  const bytes: number[] = [];
  let v = value;
  do {
    let b = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) b |= 0x80;
    bytes.push(b);
  } while (v > 0);
  return Buffer.from(bytes);
}

function tag(field: number, wireType: number): Buffer {
  return varint((field << 3) | wireType);
}

function varintField(field: number, value: number): Buffer {
  return Buffer.concat([tag(field, 0), varint(value)]);
}

function bytesField(field: number, payload: Buffer | string): Buffer {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  return Buffer.concat([tag(field, 2), varint(buf.length), buf]);
}

function doubleField(field: number, value: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeDoubleLE(value);
  return Buffer.concat([tag(field, 1), buf]);
}

function floatField(field: number, value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeFloatLE(value);
  return Buffer.concat([tag(field, 5), buf]);
}

function grpcWebFrame(payload: Buffer): Buffer {
  const header = Buffer.alloc(5);
  header.writeUInt32BE(payload.length, 1);
  return Buffer.concat([header, payload]);
}

function gatewayResponse(opts: {
  lastSeenSeconds?: number;
  name?: string;
  location?: Buffer;
}): Buffer {
  const gatewayParts: Buffer[] = [bytesField(1, 'eui')];
  if (opts.name) gatewayParts.push(bytesField(2, opts.name));
  if (opts.location) gatewayParts.push(bytesField(4, opts.location));
  const parts: Buffer[] = [bytesField(1, Buffer.concat(gatewayParts))];
  if (opts.lastSeenSeconds !== undefined) {
    parts.push(bytesField(4, varintField(1, opts.lastSeenSeconds)));
  }
  return grpcWebFrame(Buffer.concat(parts));
}

// --- Fake https.request ---

type FakeReq = EventEmitter & {
  write: jest.Mock;
  end: jest.Mock;
  destroy: jest.Mock;
};

function mockHttpsResponse(
  statusCode: number,
  body: Buffer | Buffer[] = Buffer.alloc(0),
): void {
  mockHttpsRequest.mockImplementationOnce(
    (_opts: unknown, callback: (res: EventEmitter) => void) => {
      const req = new EventEmitter() as FakeReq;
      req.write = jest.fn();
      req.destroy = jest.fn();
      req.end = jest.fn(() => {
        const res = Object.assign(new EventEmitter(), { statusCode });
        callback(res);
        for (const chunk of Array.isArray(body) ? body : [body]) {
          res.emit('data', chunk);
        }
        res.emit('end');
      });
      return req;
    },
  );
}

function mockHttpsRequestEvent(event: 'error' | 'timeout'): FakeReq {
  const req = new EventEmitter() as FakeReq;
  req.write = jest.fn();
  req.destroy = jest.fn();
  req.end = jest.fn(() => {
    if (event === 'error') req.emit('error', new Error('ECONNREFUSED'));
    else req.emit('timeout');
  });
  mockHttpsRequest.mockImplementationOnce(() => req);
  return req;
}

describe('ChirpstackBridgeService', () => {
  let service: ChirpstackBridgeService;

  const baseGateway = {
    id: 'gw-1',
    eui: 'ac1f09fffe262e9d',
    name: 'RAK Gateway',
    district: 'Sen Sok',
    isOnline: false,
    lastSeenAt: null,
  };

  const makeGateway = (overrides: Partial<Gateway> = {}): Gateway =>
    ({ ...baseGateway, ...overrides }) as unknown as Gateway;

  const mockQueryBuilder = {
    where: jest.fn().mockReturnThis(),
    getMany: jest.fn(),
  };

  const mockGatewayRepo = {
    find: jest.fn(),
    save: jest.fn(),
    createQueryBuilder: jest.fn(() => mockQueryBuilder),
  };

  const defaultConfig = (key: string): any => {
    if (key === 'CHIRPSTACK_SERVER_HOST') return 'lora-dev.saatwash.com';
    if (key === 'CHIRPSTACK_API_TOKEN') return 'mock-token-123';
    if (key === 'GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') return 3600;
    return undefined;
  };

  const mockConfigService = {
    get: jest.fn<any, [string]>(defaultConfig),
  };

  const mockWebsocketService = {
    emitToSuperAdmins: jest.fn(),
    emitToDistrict: jest.fn(),
  };

  const mockAlertsService = {
    handleGatewayStatusChange: jest.fn(),
  };

  const subAdmin: RequestUser = {
    userId: 'u-1',
    email: 'sub@example.com',
    role: UserRole.SUB_ADMIN,
    district: 'Sen Sok',
  };

  const onlineStatus = (
    overrides: Partial<ChirpStackGatewayStatus> = {},
  ): ChirpStackGatewayStatus => ({
    gatewayId: 'ac1f09fffe262e9d',
    name: 'RAK Gateway',
    lastSeenAt: new Date(),
    isOnline: true,
    ...overrides,
  });

  async function createService(withAlerts = false) {
    const providers: any[] = [
      ChirpstackBridgeService,
      { provide: getRepositoryToken(Gateway), useValue: mockGatewayRepo },
      { provide: ConfigService, useValue: mockConfigService },
      { provide: WebsocketService, useValue: mockWebsocketService },
    ];
    if (withAlerts) {
      providers.push({ provide: AlertsService, useValue: mockAlertsService });
    }
    const module: TestingModule = await Test.createTestingModule({
      providers,
    }).compile();
    return module.get<ChirpstackBridgeService>(ChirpstackBridgeService);
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    mockHttpsRequest.mockReset();
    mockConfigService.get.mockImplementation(defaultConfig);
    mockGatewayRepo.find.mockImplementation(() =>
      Promise.resolve([makeGateway()]),
    );
    mockGatewayRepo.save.mockImplementation((gw) => Promise.resolve(gw));
    mockQueryBuilder.getMany.mockImplementation(() =>
      Promise.resolve([makeGateway()]),
    );

    service = await createService();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.useRealTimers();
  });

  describe('onApplicationBootstrap & onModuleDestroy', () => {
    it('should schedule sync timer when host and token are present', () => {
      service.onApplicationBootstrap();
      expect(service['syncTimer']).not.toBeNull();
      expect(service['initialTimer']).not.toBeNull();
    });

    it('should clear timers on destroy', () => {
      service.onApplicationBootstrap();
      service.onModuleDestroy();
      expect(service['syncTimer']).toBeNull();
      expect(service['initialTimer']).toBeNull();
    });

    it('should not schedule anything when ChirpStack is not configured', () => {
      mockConfigService.get.mockReturnValue(undefined);
      service.onApplicationBootstrap();
      expect(service['syncTimer']).toBeNull();
      expect(service['initialTimer']).toBeNull();
    });

    it('should run the initial and periodic syncs from the timers', () => {
      jest.useFakeTimers();
      const sync = jest
        .spyOn(service, 'syncAllGateways')
        .mockResolvedValue({ total: 0, synced: 0, results: [] });

      service.onApplicationBootstrap();
      jest.advanceTimersByTime(3000);
      expect(sync).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime(600 * 1000);
      expect(sync).toHaveBeenCalledTimes(2);
    });
  });

  describe('syncAllGateways', () => {
    it('should update gateway when ChirpStack returns valid status', async () => {
      const liveDate = new Date();
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(onlineStatus({ lastSeenAt: liveDate }));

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
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce(
        onlineStatus({
          latitude: 11.56724,
          longitude: 104.85713,
          altitude: -35,
        }),
      );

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
      expect(mockGatewayRepo.find).not.toHaveBeenCalled();
    });

    it('should skip a sync that starts while another is still running', async () => {
      service['isSyncing'] = true;

      const result = await service.syncAllGateways();

      expect(result).toEqual({ total: 0, synced: 0, results: [] });
      expect(mockGatewayRepo.find).not.toHaveBeenCalled();
    });

    it('should skip gateways without an EUI', async () => {
      mockGatewayRepo.find.mockResolvedValueOnce([
        makeGateway({ eui: '   ' }),
        makeGateway({ eui: null as unknown as string }),
      ]);
      const fetch = jest.spyOn(service, 'fetchGatewayStatus');

      const result = await service.syncAllGateways();

      expect(fetch).not.toHaveBeenCalled();
      expect(result).toEqual({ total: 2, synced: 0, results: [] });
    });

    it('should not save or broadcast when nothing changed', async () => {
      const lastSeenAt = new Date('2026-09-01T00:00:00Z');
      mockGatewayRepo.find.mockResolvedValueOnce([
        makeGateway({
          isOnline: true,
          lastSeenAt,
          latitude: 11.5,
          longitude: 104.8,
        }),
      ]);
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce(
        onlineStatus({
          lastSeenAt: new Date(lastSeenAt),
          latitude: 11.5,
          longitude: 104.8,
        }),
      );

      const result = await service.syncAllGateways();

      expect(result.synced).toBe(1);
      expect(mockGatewayRepo.save).not.toHaveBeenCalled();
      expect(mockWebsocketService.emitToSuperAdmins).not.toHaveBeenCalled();
    });

    it('should skip gateways ChirpStack does not know about', async () => {
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce(null);

      const result = await service.syncAllGateways();

      expect(result).toEqual({ total: 1, synced: 0, results: [] });
      expect(mockGatewayRepo.save).not.toHaveBeenCalled();
    });

    it('should keep syncing other gateways when one fails', async () => {
      mockGatewayRepo.find.mockResolvedValueOnce([
        makeGateway({ id: 'gw-1' }),
        makeGateway({ id: 'gw-2', eui: 'AC1F09FFFE000001' }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockRejectedValueOnce(new Error('boom'))
        .mockRejectedValueOnce('plain failure');

      const result = await service.syncAllGateways();

      expect(result).toEqual({ total: 2, synced: 0, results: [] });
      expect(service['isSyncing']).toBe(false);
    });

    it('should refresh lastSeenAt and coordinates without a status change', async () => {
      const newSeen = new Date();
      mockGatewayRepo.find.mockResolvedValueOnce([
        makeGateway({
          isOnline: true,
          district: null as unknown as string,
          lastSeenAt: new Date('2026-01-01T00:00:00Z'),
          latitude: 1,
          longitude: 2,
        }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(
          onlineStatus({ lastSeenAt: newSeen, latitude: 3, longitude: 4 }),
        );

      await service.syncAllGateways();

      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          lastSeenAt: newSeen,
          latitude: 3,
          longitude: 4,
        }),
      );
      expect(mockWebsocketService.emitToDistrict).not.toHaveBeenCalled();
    });

    it('should keep the stored lastSeenAt when ChirpStack has none', async () => {
      const storedSeen = new Date('2026-01-01T00:00:00Z');
      mockGatewayRepo.find.mockResolvedValueOnce([
        makeGateway({ isOnline: true, lastSeenAt: storedSeen }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(
          onlineStatus({ isOnline: false, lastSeenAt: null }),
        );

      await service.syncAllGateways();

      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ isOnline: false, lastSeenAt: storedSeen }),
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({ latitude: null, longitude: null }),
      );
    });

    it('should raise a gateway alert when the online status flips', async () => {
      service = await createService(true);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(onlineStatus());

      await service.syncAllGateways();

      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'gw-1', isOnline: true }),
        true,
      );
    });
  });

  describe('syncGatewaysByUser', () => {
    it('should delegate to a full sync for super admins', async () => {
      const full = jest
        .spyOn(service, 'syncAllGateways')
        .mockResolvedValue({ total: 5, synced: 5, results: [] });

      const result = await service.syncGatewaysByUser({
        ...subAdmin,
        role: UserRole.SUPER_ADMIN,
      });

      expect(full).toHaveBeenCalled();
      expect(result.total).toBe(5);
    });

    it('should return nothing when ChirpStack is not configured', async () => {
      mockConfigService.get.mockReturnValue(undefined);

      const result = await service.syncGatewaysByUser(subAdmin);

      expect(result).toEqual({ total: 0, synced: 0, results: [] });
      expect(mockGatewayRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('should return nothing for a sub admin without a district', async () => {
      const result = await service.syncGatewaysByUser({
        ...subAdmin,
        district: null,
      });

      expect(result).toEqual({ total: 0, synced: 0, results: [] });
      expect(mockGatewayRepo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('should only sync gateways in the sub admin district', async () => {
      service = await createService(true);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(
          onlineStatus({ latitude: 11.56, longitude: 104.85 }),
        );

      const result = await service.syncGatewaysByUser(subAdmin);

      expect(mockQueryBuilder.where).toHaveBeenCalledWith(
        expect.stringContaining('gateway.district'),
        expect.objectContaining({ userDist: expect.any(Array) }),
      );
      expect(result.synced).toBe(1);
      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          isOnline: true,
          latitude: 11.56,
          longitude: 104.85,
        }),
      );
      expect(mockWebsocketService.emitToDistrict).toHaveBeenCalledWith(
        'Sen Sok',
        'gateway:updated',
        expect.objectContaining({ latitude: 11.56, longitude: 104.85 }),
      );
      expect(mockAlertsService.handleGatewayStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'gw-1' }),
        true,
      );
    });

    it('should skip missing EUIs, unknown gateways and failures', async () => {
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        makeGateway({ eui: '' }),
        makeGateway({ id: 'gw-2' }),
        makeGateway({ id: 'gw-3' }),
        makeGateway({ id: 'gw-4' }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(null)
        .mockRejectedValueOnce(new Error('boom'))
        .mockRejectedValueOnce('plain failure');

      const result = await service.syncGatewaysByUser(subAdmin);

      expect(result).toEqual({ total: 4, synced: 0, results: [] });
      expect(mockGatewayRepo.save).not.toHaveBeenCalled();
    });

    it('should not save when the gateway is already up to date', async () => {
      const lastSeenAt = new Date('2026-09-01T00:00:00Z');
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        makeGateway({
          isOnline: true,
          lastSeenAt,
          latitude: 11.5,
          longitude: 104.8,
        }),
      ]);
      jest.spyOn(service, 'fetchGatewayStatus').mockResolvedValueOnce(
        onlineStatus({
          lastSeenAt: new Date(lastSeenAt),
          latitude: 11.5,
          longitude: 104.8,
        }),
      );

      const result = await service.syncGatewaysByUser(subAdmin);

      expect(result.synced).toBe(1);
      expect(mockGatewayRepo.save).not.toHaveBeenCalled();
    });

    it('should refresh lastSeenAt without a status change or district', async () => {
      const newSeen = new Date();
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        makeGateway({
          isOnline: true,
          district: null as unknown as string,
          lastSeenAt: new Date('2026-01-01T00:00:00Z'),
        }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(onlineStatus({ lastSeenAt: newSeen }));

      await service.syncGatewaysByUser(subAdmin);

      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ lastSeenAt: newSeen }),
      );
      expect(mockWebsocketService.emitToSuperAdmins).toHaveBeenCalledWith(
        'gateway:updated',
        expect.objectContaining({ latitude: null, longitude: null }),
      );
      expect(mockWebsocketService.emitToDistrict).not.toHaveBeenCalled();
    });

    it('should keep the stored lastSeenAt when ChirpStack has none', async () => {
      const storedSeen = new Date('2026-01-01T00:00:00Z');
      mockQueryBuilder.getMany.mockResolvedValueOnce([
        makeGateway({ isOnline: true, lastSeenAt: storedSeen }),
      ]);
      jest
        .spyOn(service, 'fetchGatewayStatus')
        .mockResolvedValueOnce(
          onlineStatus({ isOnline: false, lastSeenAt: null }),
        );

      await service.syncGatewaysByUser(subAdmin);

      expect(mockGatewayRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ isOnline: false, lastSeenAt: storedSeen }),
      );
    });
  });

  describe('fetchGatewayStatus', () => {
    const host = 'https://lora-dev.saatwash.com/api';

    it('should return null for an EUI with no hex characters', async () => {
      await expect(
        service.fetchGatewayStatus(host, 'zzzz', 'token'),
      ).resolves.toBeNull();
      expect(mockHttpsRequest).not.toHaveBeenCalled();
    });

    it('should call the ChirpStack gRPC-Web endpoint and decode the gateway', async () => {
      const lastSeenSeconds = Math.floor(Date.now() / 1000) - 60;
      const location = Buffer.concat([
        doubleField(1, 11.56724),
        doubleField(2, 104.85713),
        doubleField(3, -35),
      ]);
      const body = gatewayResponse({
        lastSeenSeconds,
        name: 'RAK Gateway',
        location,
      });
      // Split the body to exercise chunked responses.
      mockHttpsResponse(200, [body.subarray(0, 7), body.subarray(7)]);

      const status = await service.fetchGatewayStatus(
        host,
        'AC1F:09FF:FE26:2E9D',
        'token',
      );

      expect(mockHttpsRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          hostname: 'lora-dev.saatwash.com',
          path: '/api.GatewayService/Get',
          method: 'POST',
          headers: expect.objectContaining({
            authorization: 'Bearer token',
          }),
        }),
        expect.any(Function),
      );
      expect(status).toEqual({
        gatewayId: 'ac1f09fffe262e9d',
        name: 'RAK Gateway',
        lastSeenAt: new Date(lastSeenSeconds * 1000),
        isOnline: true,
        latitude: 11.56724,
        longitude: 104.85713,
        altitude: -35,
      });
    });

    it('should mark a gateway offline when its last uplink is too old', async () => {
      const lastSeenSeconds = Math.floor(Date.now() / 1000) - 2 * 3600;
      mockHttpsResponse(200, gatewayResponse({ lastSeenSeconds }));

      const status = await service.fetchGatewayStatus(
        host,
        'ac1f09fffe262e9d',
        'token',
      );

      expect(status).toEqual(
        expect.objectContaining({
          isOnline: false,
          name: undefined,
          latitude: null,
          longitude: null,
          altitude: null,
        }),
      );
    });

    it('should treat a gateway that has never been seen as offline', async () => {
      mockHttpsResponse(200, gatewayResponse({ name: 'Never Seen' }));

      const status = await service.fetchGatewayStatus(
        host,
        'ac1f09fffe262e9d',
        'token',
      );

      expect(status).toEqual(
        expect.objectContaining({
          name: 'Never Seen',
          lastSeenAt: null,
          isOnline: false,
        }),
      );
    });

    it('should decode float coordinates and ignore unknown location fields', async () => {
      const location = Buffer.concat([
        floatField(1, 11.5),
        varintField(2, 7),
        bytesField(3, 'not-a-number'),
      ]);
      mockHttpsResponse(200, gatewayResponse({ location }));

      const status = await service.fetchGatewayStatus(
        host,
        'ac1f09fffe262e9d',
        'token',
      );

      expect(status).toEqual(
        expect.objectContaining({
          latitude: 11.5,
          longitude: null,
          altitude: null,
        }),
      );
    });

    it('should ignore a timestamp without seconds', async () => {
      const payload = Buffer.concat([
        bytesField(1, bytesField(2, 'GW')),
        bytesField(4, varintField(2, 5)),
      ]);
      mockHttpsResponse(200, grpcWebFrame(payload));

      const status = await service.fetchGatewayStatus(
        host,
        'ac1f09fffe262e9d',
        'token',
      );

      expect(status).toEqual(
        expect.objectContaining({ name: 'GW', lastSeenAt: null }),
      );
    });

    it('should stop decoding at unsupported or truncated fields', async () => {
      const truncatedDouble = Buffer.concat([tag(5, 1), Buffer.alloc(3)]);
      const truncatedFloat = Buffer.concat([tag(6, 5), Buffer.alloc(2)]);
      const unsupported = tag(7, 3);

      for (const tail of [truncatedDouble, truncatedFloat, unsupported]) {
        const payload = Buffer.concat([
          bytesField(4, varintField(1, 1_000_000)),
          tail,
        ]);
        mockHttpsResponse(200, grpcWebFrame(payload));

        const status = await service.fetchGatewayStatus(
          host,
          'ac1f09fffe262e9d',
          'token',
        );

        expect(status?.lastSeenAt).toEqual(new Date(1_000_000 * 1000));
      }
    });

    it('should return null for a non-200 response', async () => {
      mockHttpsResponse(404);

      await expect(
        service.fetchGatewayStatus(host, 'ac1f09fffe262e9d', 'token'),
      ).resolves.toBeNull();
    });

    it('should return null for an empty gRPC-Web body', async () => {
      mockHttpsResponse(200, Buffer.alloc(5));

      await expect(
        service.fetchGatewayStatus(host, 'ac1f09fffe262e9d', 'token'),
      ).resolves.toBeNull();
    });

    it('should return null when the response cannot be processed', async () => {
      mockHttpsResponse(200, gatewayResponse({ lastSeenSeconds: 1 }));
      mockConfigService.get.mockImplementation(() => {
        throw new Error('config unavailable');
      });

      await expect(
        service.fetchGatewayStatus(host, 'ac1f09fffe262e9d', 'token'),
      ).resolves.toBeNull();
    });

    it('should return null on a network error', async () => {
      mockHttpsRequestEvent('error');

      await expect(
        service.fetchGatewayStatus(host, 'ac1f09fffe262e9d', 'token'),
      ).resolves.toBeNull();
    });

    it('should destroy the request and return null on timeout', async () => {
      const req = mockHttpsRequestEvent('timeout');

      await expect(
        service.fetchGatewayStatus(host, 'ac1f09fffe262e9d', 'token'),
      ).resolves.toBeNull();
      expect(req.destroy).toHaveBeenCalled();
    });
  });

  describe('configuration', () => {
    const envKeys = [
      'CHIRPSTACK_SERVER_HOST',
      'CHIRPSTACK_API_TOKEN',
      'CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS',
    ];
    let savedEnv: Record<string, string | undefined>;

    beforeEach(() => {
      savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
      envKeys.forEach((k) => delete process.env[k]);
    });

    afterEach(() => {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    });

    it('should strip the scheme and path from the configured host', () => {
      mockConfigService.get.mockImplementation((key: string): any =>
        key === 'CHIRPSTACK_SERVER_HOST'
          ? 'https://lora.example.com/api/v4'
          : undefined,
      );
      expect(service['getChirpStackHost']()).toBe('lora.example.com');
    });

    it('should fall back to environment variables for host and token', () => {
      mockConfigService.get.mockReturnValue(undefined);
      process.env.CHIRPSTACK_SERVER_HOST = 'http://env-host.local';
      process.env.CHIRPSTACK_API_TOKEN = ' env-token ';

      expect(service['getChirpStackHost']()).toBe('env-host.local');
      expect(service['getChirpStackToken']()).toBe('env-token');
    });

    it('should return empty host and token when nothing is configured', () => {
      mockConfigService.get.mockReturnValue(undefined);

      expect(service['getChirpStackHost']()).toBe('');
      expect(service['getChirpStackToken']()).toBe('');
    });

    it('should use the configured sync interval', () => {
      mockConfigService.get.mockImplementation((key: string): any =>
        key === 'CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS' ? 120 : undefined,
      );
      expect(service.getSyncIntervalMs()).toBe(120 * 1000);
    });

    it('should read the sync interval from the environment', () => {
      mockConfigService.get.mockReturnValue(undefined);
      process.env.CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS = '30';
      expect(service.getSyncIntervalMs()).toBe(30 * 1000);
    });

    it('should default the sync interval to 10 minutes', () => {
      mockConfigService.get.mockReturnValue(undefined);
      expect(service.getSyncIntervalMs()).toBe(600 * 1000);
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
