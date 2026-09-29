import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { INestApplication, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PassportModule, PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { JwtModule, JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { IotController } from './iot.controller';
import { IotService } from './iot.service';
import { ChirpstackBridgeService } from './chirpstack-bridge.service';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { ROLES_KEY } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ChirpstackApiKeyGuard } from '../../common/guards/chirpstack-api-key.guard';
import { BYPASS_MAINTENANCE_KEY } from '../../common/decorators/bypass-maintenance.decorator';
import { MaintenanceGuard } from '../system-settings/guards/maintenance.guard';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import { APP_GUARD } from '@nestjs/core';

const TEST_JWT_SECRET = 'test-jwt-secret-for-regression-test';

@Injectable()
class TestJwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor() {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: TEST_JWT_SECRET,
    });
  }

  validate(payload: any) {
    return {
      userId: payload.sub,
      email: payload.email,
      role: payload.role,
    };
  }
}

describe('IotController', () => {
  let controller: IotController;
  let iotService: IotService;
  let _configService: ConfigService;
  let reflector: Reflector;

  const mockIotService = {
    handleChirpstackEvent: jest.fn().mockResolvedValue({
      status: 'success',
      message: 'Processed',
    }),
  };

  const mockConfigService = {
    get: jest.fn(),
  };

  const mockChirpstackBridgeService = {
    syncAllGateways: jest
      .fn()
      .mockResolvedValue({ total: 1, synced: 1, results: [] }),
    syncGatewaysByUser: jest
      .fn()
      .mockResolvedValue({ total: 1, synced: 1, results: [] }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [IotController],
      providers: [
        Reflector,
        { provide: IotService, useValue: mockIotService },
        { provide: ConfigService, useValue: mockConfigService },
        {
          provide: ChirpstackBridgeService,
          useValue: mockChirpstackBridgeService,
        },
      ],
    }).compile();

    controller = module.get<IotController>(IotController);
    iotService = module.get<IotService>(IotService);
    _configService = module.get<ConfigService>(ConfigService);
    reflector = module.get<Reflector>(Reflector);
  });

  describe('syncGateways and triggerSyncGateways', () => {
    const mockSuperAdmin = {
      userId: 'u-super',
      email: 'super@example.com',
      role: UserRole.SUPER_ADMIN,
    };

    const mockSubAdmin = {
      userId: 'u-sub',
      email: 'sub@example.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };

    it('should delegate GET syncGateways to ChirpstackBridgeService.syncGatewaysByUser with the caller', async () => {
      const result = await controller.syncGateways(mockSuperAdmin);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledTimes(1);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledWith(mockSuperAdmin);
      expect(result).toEqual({ total: 1, synced: 1, results: [] });
    });

    it('should delegate POST triggerSyncGateways to ChirpstackBridgeService.syncGatewaysByUser with the caller', async () => {
      const result = await controller.triggerSyncGateways(mockSubAdmin);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledWith(mockSubAdmin);
      expect(result).toEqual({ total: 1, synced: 1, results: [] });
    });
  });

  describe('Security and Guard Configuration (Regression Tests)', () => {
    it('should NOT mark IotController class as @Public()', () => {
      const isPublicClass = reflector.get<boolean>(
        IS_PUBLIC_KEY,
        IotController,
      );
      expect(isPublicClass).toBeUndefined();
    });

    it('should NOT mark syncGateways or triggerSyncGateways endpoint as @Public()', () => {
      expect(
        reflector.get<boolean>(IS_PUBLIC_KEY, controller.syncGateways),
      ).toBeUndefined();
      expect(
        reflector.get<boolean>(IS_PUBLIC_KEY, controller.triggerSyncGateways),
      ).toBeUndefined();
    });

    it('should explicitly mark healthCheck as @Public()', () => {
      const isPublic = reflector.get<boolean>(
        IS_PUBLIC_KEY,
        controller.healthCheck,
      );
      expect(isPublic).toBe(true);
    });

    it('should explicitly mark handleEvents and handleAlias as @Public()', () => {
      expect(
        reflector.get<boolean>(IS_PUBLIC_KEY, controller.handleEvents),
      ).toBe(true);
      expect(
        reflector.get<boolean>(IS_PUBLIC_KEY, controller.handleAlias),
      ).toBe(true);
    });

    it('should NOT mark IotController class as @BypassMaintenance()', () => {
      const bypassClass = reflector.get<boolean>(
        BYPASS_MAINTENANCE_KEY,
        IotController,
      );
      expect(bypassClass).toBeUndefined();
    });

    it('should NOT mark syncGateways or triggerSyncGateways with @BypassMaintenance()', () => {
      expect(
        reflector.get<boolean>(BYPASS_MAINTENANCE_KEY, controller.syncGateways),
      ).toBeUndefined();
      expect(
        reflector.get<boolean>(
          BYPASS_MAINTENANCE_KEY,
          controller.triggerSyncGateways,
        ),
      ).toBeUndefined();
    });

    it('should explicitly mark healthCheck as @BypassMaintenance()', () => {
      const bypassHealth = reflector.get<boolean>(
        BYPASS_MAINTENANCE_KEY,
        controller.healthCheck,
      );
      expect(bypassHealth).toBe(true);
    });

    it('should explicitly mark handleEvents and handleAlias as @BypassMaintenance()', () => {
      expect(
        reflector.get<boolean>(BYPASS_MAINTENANCE_KEY, controller.handleEvents),
      ).toBe(true);
      expect(
        reflector.get<boolean>(BYPASS_MAINTENANCE_KEY, controller.handleAlias),
      ).toBe(true);
    });

    it('should attach JwtAuthGuard and RolesGuard to both syncGateways and triggerSyncGateways', () => {
      for (const handler of [
        controller.syncGateways,
        controller.triggerSyncGateways,
      ]) {
        const guards = Reflect.getMetadata('__guards__', handler) || [];
        expect(guards).toContain(JwtAuthGuard);
        expect(guards).toContain(RolesGuard);
      }
    });

    it('should require administrator roles (SUPER_ADMIN and SUB_ADMIN) for sync endpoints', () => {
      for (const handler of [
        controller.syncGateways,
        controller.triggerSyncGateways,
      ]) {
        const requiredRoles = reflector.get<UserRole[]>(ROLES_KEY, handler);
        expect(requiredRoles).toBeDefined();
        expect(requiredRoles).toContain(UserRole.SUPER_ADMIN);
        expect(requiredRoles).toContain(UserRole.SUB_ADMIN);
        expect(requiredRoles).not.toContain(UserRole.COLLECTOR);
        expect(requiredRoles).not.toContain(UserRole.OWNER);
        expect(requiredRoles).not.toContain(UserRole.TECHNICIAN);
      }
    });
  });

  describe('RolesGuard Unit Enforcement on syncGateways', () => {
    let rolesGuard: RolesGuard;

    beforeEach(() => {
      rolesGuard = new RolesGuard(reflector);
    });

    const createExecutionContext = (user?: any) => {
      return {
        getHandler: () => controller.syncGateways,
        getClass: () => IotController,
        switchToHttp: () => ({
          getRequest: () => ({ user }),
        }),
      } as any;
    };

    it('should reject anonymous caller with no user object (regression)', () => {
      const context = createExecutionContext(undefined);
      expect(rolesGuard.canActivate(context)).toBe(false);
    });

    it('should reject caller without a role (regression)', () => {
      const context = createExecutionContext({ userId: 'u-anon' });
      expect(rolesGuard.canActivate(context)).toBe(false);
    });

    it('should reject non-admin roles (collector, owner, technician)', () => {
      for (const role of [
        UserRole.COLLECTOR,
        UserRole.OWNER,
        UserRole.TECHNICIAN,
      ]) {
        const context = createExecutionContext({ userId: 'u-user', role });
        expect(rolesGuard.canActivate(context)).toBe(false);
      }
    });

    it('should allow SUPER_ADMIN and SUB_ADMIN roles', () => {
      const superAdminCtx = createExecutionContext({
        userId: 'u-admin',
        role: UserRole.SUPER_ADMIN,
      });
      expect(rolesGuard.canActivate(superAdminCtx)).toBe(true);

      const subAdminCtx = createExecutionContext({
        userId: 'u-subadmin',
        role: UserRole.SUB_ADMIN,
      });
      expect(rolesGuard.canActivate(subAdminCtx)).toBe(true);
    });
  });

  describe('HTTP E2E Regression: Rejection of Anonymous and Unauthorized Requests', () => {
    let app: INestApplication;
    let jwtService: JwtService;

    beforeAll(async () => {
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [
          PassportModule.register({ defaultStrategy: 'jwt' }),
          JwtModule.register({
            secret: TEST_JWT_SECRET,
            signOptions: { expiresIn: '1h' },
          }),
        ],
        controllers: [IotController],
        providers: [
          TestJwtStrategy,
          JwtAuthGuard,
          RolesGuard,
          { provide: IotService, useValue: mockIotService },
          { provide: ConfigService, useValue: mockConfigService },
          {
            provide: ChirpstackBridgeService,
            useValue: mockChirpstackBridgeService,
          },
        ],
      }).compile();

      app = moduleFixture.createNestApplication();
      await app.init();

      jwtService = moduleFixture.get<JwtService>(JwtService);
    });

    afterAll(async () => {
      if (app) {
        await app.close();
      }
    });

    it('REGRESSION: GET /iot/sync/gateways without JWT must be rejected with 401 Unauthorized', async () => {
      const res = await request(app.getHttpServer()).get('/iot/sync/gateways');
      expect(res.status).toBe(401);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('REGRESSION: POST /iot/sync/gateways without JWT must be rejected with 401 Unauthorized', async () => {
      const res = await request(app.getHttpServer()).post('/iot/sync/gateways');
      expect(res.status).toBe(401);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('REGRESSION: GET /iot/sync/gateways with non-admin JWT (Collector) must be rejected with 403 Forbidden', async () => {
      const nonAdminToken = jwtService.sign({
        sub: 'user-collector-id',
        email: 'collector@example.com',
        role: UserRole.COLLECTOR,
      });

      const res = await request(app.getHttpServer())
        .get('/iot/sync/gateways')
        .set('Authorization', `Bearer ${nonAdminToken}`);

      expect(res.status).toBe(403);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('REGRESSION: POST /iot/sync/gateways with non-admin JWT (Owner) must be rejected with 403 Forbidden', async () => {
      const nonAdminToken = jwtService.sign({
        sub: 'user-owner-id',
        email: 'owner@example.com',
        role: UserRole.OWNER,
      });

      const res = await request(app.getHttpServer())
        .post('/iot/sync/gateways')
        .set('Authorization', `Bearer ${nonAdminToken}`);

      expect(res.status).toBe(403);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('SUCCESS: GET /iot/sync/gateways with Super Admin JWT must succeed with 200 OK', async () => {
      const superAdminToken = jwtService.sign({
        sub: 'user-super-admin-id',
        email: 'superadmin@example.com',
        role: UserRole.SUPER_ADMIN,
      });

      const res = await request(app.getHttpServer())
        .get('/iot/sync/gateways')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ total: 1, synced: 1, results: [] });
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledTimes(1);
    });

    it('SUCCESS: POST /iot/sync/gateways with Sub Admin JWT must succeed with 200 OK and pass user to bridge service', async () => {
      const subAdminToken = jwtService.sign({
        sub: 'user-sub-admin-id',
        email: 'subadmin@example.com',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      const res = await request(app.getHttpServer())
        .post('/iot/sync/gateways')
        .set('Authorization', `Bearer ${subAdminToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ total: 1, synced: 1, results: [] });
      expect(mockChirpstackBridgeService.syncGatewaysByUser).toHaveBeenCalled();
      // Verify that the user object (with district) was passed through
      const calledWithUser =
        mockChirpstackBridgeService.syncGatewaysByUser.mock.calls[
          mockChirpstackBridgeService.syncGatewaysByUser.mock.calls.length - 1
        ][0];
      expect(calledWithUser.role).toBe(UserRole.SUB_ADMIN);
    });

    it('PUBLIC: GET /iot healthCheck must remain accessible without any JWT', async () => {
      const res = await request(app.getHttpServer()).get('/iot');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('healthy');
    });

    describe('Machine Authentication Integration: Only GATEWAY_API_KEY configured', () => {
      const GATEWAY_SECRET = 'secure-gateway-machine-key-xyz';

      beforeEach(() => {
        mockConfigService.get.mockImplementation((key: string) => {
          if (key === 'GATEWAY_API_KEY') return GATEWAY_SECRET;
          return undefined;
        });
      });

      it('INTEGRATION: Anonymous POST /iot/events must be rejected with 401 Unauthorized', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .send(payload);

        expect(res.status).toBe(401);
        expect(res.body.message).toContain(
          'Missing or invalid machine API key',
        );
        expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
      });

      it('INTEGRATION: POST /iot/events with invalid x-api-key must be rejected with 401 Unauthorized', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-api-key', 'wrong-gateway-key')
          .send(payload);

        expect(res.status).toBe(401);
        expect(res.body.message).toContain(
          'Missing or invalid machine API key',
        );
        expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
      });

      it('INTEGRATION: POST /iot/events with valid x-api-key matching GATEWAY_API_KEY must succeed with 200 OK', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-api-key', GATEWAY_SECRET)
          .send(payload);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'success', message: 'Processed' });
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
          'up',
          payload,
        );
      });

      it('INTEGRATION: POST /iot/events with valid Authorization: Bearer matching GATEWAY_API_KEY must succeed with 200 OK', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('Authorization', `Bearer ${GATEWAY_SECRET}`)
          .send(payload);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'success', message: 'Processed' });
      });

      it('INTEGRATION: Alias POST /iot with valid GATEWAY_API_KEY must succeed with 200 OK', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot')
          .set('x-api-key', GATEWAY_SECRET)
          .send(payload);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'success', message: 'Processed' });
      });

      it('INTEGRATION: Alias POST /iot without key must be rejected with 401 Unauthorized', async () => {
        const payload = {
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 45 },
        };

        const res = await request(app.getHttpServer())
          .post('/iot')
          .send(payload);

        expect(res.status).toBe(401);
      });
    });

    describe('Machine Authentication Integration: Fail closed when no keys configured', () => {
      beforeEach(() => {
        mockConfigService.get.mockReturnValue(undefined);
      });

      it('INTEGRATION: POST /iot/events must be rejected with 401 when no machine keys configured on server', async () => {
        const oldCs = process.env.CHIRPSTACK_API_KEY;
        const oldGw = process.env.GATEWAY_API_KEY;
        delete process.env.CHIRPSTACK_API_KEY;
        delete process.env.GATEWAY_API_KEY;

        try {
          const payload = {
            deviceInfo: { devEui: '0102030405060708' },
            object: { fillLevel: 45 },
          };

          const res = await request(app.getHttpServer())
            .post('/iot/events')
            .set('x-api-key', 'any-key')
            .send(payload);

          expect(res.status).toBe(401);
          expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
        } finally {
          if (oldCs !== undefined) process.env.CHIRPSTACK_API_KEY = oldCs;
          if (oldGw !== undefined) process.env.GATEWAY_API_KEY = oldGw;
        }
      });
    });

    describe('Machine Authentication Integration: Webhook alternate header support', () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 45 },
      };

      beforeEach(() => {
        mockConfigService.get.mockImplementation((key: string) => {
          if (key === 'GATEWAY_API_KEY') return 'valid-gateway-key';
          if (key === 'CHIRPSTACK_API_KEY') return 'valid-chirpstack-key';
          return undefined;
        });
      });

      it('INTEGRATION: POST /iot/events succeeds with alternate header x-gateway-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-gateway-key', 'valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
          'up',
          payload,
        );
      });

      it('INTEGRATION: POST /iot/events succeeds with alternate header x-chirpstack-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-chirpstack-key', 'valid-chirpstack-key')
          .send(payload);

        expect(res.status).toBe(200);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
          'up',
          payload,
        );
      });

      it('INTEGRATION: POST /iot/events succeeds with alternate header x-gateway-api-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-gateway-api-key', 'valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
          'up',
          payload,
        );
      });

      it('INTEGRATION: POST /iot/events succeeds with standard x-api-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-api-key', 'valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
      });

      it('INTEGRATION: POST /iot/events succeeds with Authorization Bearer token', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('authorization', 'Bearer valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
      });

      it('INTEGRATION: POST /iot alias succeeds with x-gateway-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot')
          .set('x-gateway-key', 'valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
      });

      it('INTEGRATION: POST /iot/webhook alias succeeds with x-gateway-key', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/webhook')
          .set('x-gateway-key', 'valid-gateway-key')
          .send(payload);

        expect(res.status).toBe(200);
      });

      it('INTEGRATION: POST /iot/events rejects missing API key with 401', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .send(payload);

        expect(res.status).toBe(401);
      });

      it('INTEGRATION: POST /iot/events rejects wrong API key with 401', async () => {
        const res = await request(app.getHttpServer())
          .post('/iot/events')
          .set('x-gateway-key', 'wrong-key')
          .send(payload);

        expect(res.status).toBe(401);
      });
    });
  });

  describe('healthCheck', () => {
    it('should return healthy status', () => {
      const result = controller.healthCheck();
      expect(result.status).toBe('healthy');
      expect(result.service).toContain('ChirpStack');
    });
  });

  describe('handleEvents', () => {
    it('should forward event and payload to IotService', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 70 },
      } as any;

      const result = await controller.handleEvents(payload, 'up');

      expect(iotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        payload,
      );
      expect(result).toEqual({ status: 'success', message: 'Processed' });
    });

    it('should default event to "up" if query param is omitted', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
      } as any;

      await controller.handleEvents(payload, undefined);

      expect(iotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        payload,
      );
    });

    it('should handle alias routes correctly', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
      } as any;

      const result = await controller.handleAlias(payload, 'join');

      expect(iotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'join',
        payload,
      );
      expect(result).toEqual({ status: 'success', message: 'Processed' });
    });

    describe('Guard protection and endpoint security', () => {
      it('should have ChirpstackApiKeyGuard applied to handleEvents', () => {
        const guards = Reflect.getMetadata(
          '__guards__',
          controller.handleEvents,
        );
        expect(guards).toBeDefined();
        expect(guards).toContain(ChirpstackApiKeyGuard);
      });

      it('should have ChirpstackApiKeyGuard applied to handleAlias', () => {
        const guards = Reflect.getMetadata(
          '__guards__',
          controller.handleAlias,
        );
        expect(guards).toBeDefined();
        expect(guards).toContain(ChirpstackApiKeyGuard);
      });
    });
  });

  describe('Maintenance Mode Enforcement (Regression: Sub-Admin cannot sync during maintenance)', () => {
    let maintenanceApp: INestApplication;
    let maintenanceJwtService: JwtService;
    const MACHINE_KEY = 'maint-test-key-123';

    const mockSettingsService = {
      getPublicMaintenance: jest.fn(),
      isPublicApiEnabled: jest.fn().mockResolvedValue(true),
      isApiVersionHeaderRequired: jest.fn().mockResolvedValue(false),
    };

    const mockConfigWithMaint = {
      get: jest.fn((key: string) => {
        if (key === 'JWT_SECRET') return TEST_JWT_SECRET;
        if (key === 'GATEWAY_API_KEY') return MACHINE_KEY;
        return undefined;
      }),
    };

    beforeAll(async () => {
      const fixture: TestingModule = await Test.createTestingModule({
        imports: [
          PassportModule.register({ defaultStrategy: 'jwt' }),
          JwtModule.register({
            secret: TEST_JWT_SECRET,
            signOptions: { expiresIn: '1h' },
          }),
        ],
        controllers: [IotController],
        providers: [
          TestJwtStrategy,
          JwtAuthGuard,
          RolesGuard,
          { provide: IotService, useValue: mockIotService },
          { provide: ConfigService, useValue: mockConfigWithMaint },
          {
            provide: ChirpstackBridgeService,
            useValue: mockChirpstackBridgeService,
          },
          { provide: SystemSettingsService, useValue: mockSettingsService },
          {
            provide: APP_GUARD,
            useClass: MaintenanceGuard,
          },
        ],
      }).compile();

      maintenanceApp = fixture.createNestApplication();
      await maintenanceApp.init();

      maintenanceJwtService = fixture.get<JwtService>(JwtService);
    });

    afterAll(async () => {
      if (maintenanceApp) {
        await maintenanceApp.close();
      }
    });

    beforeEach(() => {
      mockSettingsService.getPublicMaintenance.mockResolvedValue({
        isMaintenanceMode: true,
        maintenanceMessage:
          'System is currently undergoing scheduled maintenance.',
        estimatedEndTime: '2026-09-30T00:00:00.000Z',
      });
    });

    it('REGRESSION: Sub-Admin GET /iot/sync/gateways must be blocked with 503 during maintenance mode', async () => {
      const subAdminToken = maintenanceJwtService.sign({
        sub: 'subadmin-user-id',
        email: 'subadmin@smartbin.test',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      const res = await request(maintenanceApp.getHttpServer())
        .get('/iot/sync/gateways')
        .set('Authorization', `Bearer ${subAdminToken}`);

      expect(res.status).toBe(503);
      expect(res.body.message).toContain('scheduled maintenance');
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('REGRESSION: Sub-Admin POST /iot/sync/gateways must be blocked with 503 during maintenance mode', async () => {
      const subAdminToken = maintenanceJwtService.sign({
        sub: 'subadmin-user-id',
        email: 'subadmin@smartbin.test',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      });

      const res = await request(maintenanceApp.getHttpServer())
        .post('/iot/sync/gateways')
        .set('Authorization', `Bearer ${subAdminToken}`);

      expect(res.status).toBe(503);
      expect(res.body.message).toContain('scheduled maintenance');
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).not.toHaveBeenCalled();
    });

    it('Super-Admin GET /iot/sync/gateways must bypass maintenance mode and succeed with 200 OK', async () => {
      const superAdminToken = maintenanceJwtService.sign({
        sub: 'superadmin-user-id',
        email: 'superadmin@smartbin.test',
        role: UserRole.SUPER_ADMIN,
      });

      const res = await request(maintenanceApp.getHttpServer())
        .get('/iot/sync/gateways')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledTimes(1);
    });

    it('Super-Admin POST /iot/sync/gateways must bypass maintenance mode and succeed with 200 OK', async () => {
      const superAdminToken = maintenanceJwtService.sign({
        sub: 'superadmin-user-id',
        email: 'superadmin@smartbin.test',
        role: UserRole.SUPER_ADMIN,
      });

      const res = await request(maintenanceApp.getHttpServer())
        .post('/iot/sync/gateways')
        .set('Authorization', `Bearer ${superAdminToken}`);

      expect(res.status).toBe(200);
      expect(
        mockChirpstackBridgeService.syncGatewaysByUser,
      ).toHaveBeenCalledTimes(1);
    });

    it('Health check GET /iot must bypass maintenance mode and return 200 OK', async () => {
      const res = await request(maintenanceApp.getHttpServer()).get('/iot');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('healthy');
    });

    it('Machine webhook POST /iot/events must bypass maintenance mode and return 200 OK with valid API key', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 50 },
      };

      const res = await request(maintenanceApp.getHttpServer())
        .post('/iot/events')
        .set('x-api-key', MACHINE_KEY)
        .send(payload);

      expect(res.status).toBe(200);
      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        payload,
      );
    });
  });
});
