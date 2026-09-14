import { ExecutionContext, ServiceUnavailableException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import * as jwt from 'jsonwebtoken';
import { MaintenanceGuard } from './maintenance.guard';
import { SystemSettingsService } from '../system-settings.service';
import { UserRole } from '../../users/entities/user.entity';
import { BYPASS_MAINTENANCE_KEY } from '../../../common/decorators/bypass-maintenance.decorator';

describe('MaintenanceGuard', () => {
  let guard: MaintenanceGuard;
  let settingsService: jest.Mocked<SystemSettingsService>;
  let configService: jest.Mocked<ConfigService>;
  let reflector: jest.Mocked<Reflector>;

  const createMockContext = (
    url: string,
    role?: UserRole,
    headers?: Record<string, string>,
    method?: string,
  ): ExecutionContext => {
    const request: any = {
      path: url,
      url,
      method: method || 'GET',
      headers: headers || {},
      user: role ? { userId: 'u1', role } : undefined,
    };

    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
      getHandler: () => () => {},
      getClass: () => class {},
    } as unknown as ExecutionContext;
  };

  beforeEach(() => {
    settingsService = {
      getPublicMaintenance: jest.fn(),
      isPublicApiEnabled: jest.fn(),
    } as unknown as jest.Mocked<SystemSettingsService>;

    configService = {
      get: jest.fn(),
    } as unknown as jest.Mocked<ConfigService>;

    reflector = {
      getAllAndOverride: jest.fn(),
    } as unknown as jest.Mocked<Reflector>;

    guard = new MaintenanceGuard(settingsService, configService, reflector);
  });

  it('should always allow public maintenance endpoint', async () => {
    const context = createMockContext('/settings/public/maintenance');
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
    expect(settingsService.getPublicMaintenance).not.toHaveBeenCalled();
  });

  it('should always allow login endpoint', async () => {
    const context = createMockContext('/auth/login');
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
  });

  it('should always allow uploads and favicon', async () => {
    const uploadContext = createMockContext('/uploads/photo.png');
    expect(await guard.canActivate(uploadContext)).toBe(true);

    const faviconContext = createMockContext('/favicon.ico');
    expect(await guard.canActivate(faviconContext)).toBe(true);
  });

  it('should fallback to url when path is not present', async () => {
    const request: any = {
      url: '/settings/public/maintenance',
      headers: {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    expect(await guard.canActivate(context)).toBe(true);
  });

  it('should allow regular requests when maintenance mode is disabled', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: false,
      maintenanceMessage: 'System ok',
      estimatedEndTime: null,
    });

    const context = createMockContext('/bins', UserRole.OWNER);
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
  });

  it('should throw ServiceUnavailableException when maintenance mode is active for non-admin', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: '2026-09-12T18:00:00.000Z',
    });

    const context = createMockContext('/bins', UserRole.OWNER);

    await expect(guard.canActivate(context)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('should bypass maintenance mode for SUPER_ADMIN with user role attached', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: '2026-09-12T18:00:00.000Z',
    });

    const context = createMockContext('/bins', UserRole.SUPER_ADMIN);
    const result = await guard.canActivate(context);

    expect(result).toBe(true);
  });

  it('should bypass maintenance mode for SUPER_ADMIN via verified bearer token', async () => {
    const secret = 'jwt-test-secret';
    configService.get.mockReturnValue(secret);
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: null,
    });

    const token = jwt.sign(
      { sub: 'super-admin-id', role: UserRole.SUPER_ADMIN },
      secret,
    );
    const context = createMockContext('/bins', undefined, {
      authorization: `Bearer ${token}`,
    });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should bypass maintenance mode for SUPER_ADMIN via decoded token when secret is absent', async () => {
    configService.get.mockReturnValue(null);
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: null,
    });

    const token = jwt.sign(
      { sub: 'super-admin-id-2', role: UserRole.SUPER_ADMIN },
      'any-secret',
    );
    const context = createMockContext('/bins', undefined, {
      Authorization: `Bearer ${token}`,
    });

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should block non-super-admin bearer token during maintenance mode', async () => {
    const secret = 'jwt-test-secret';
    configService.get.mockReturnValue(secret);
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: null,
    });

    const token = jwt.sign({ sub: 'owner-id', role: UserRole.OWNER }, secret);
    const context = createMockContext('/bins', undefined, {
      authorization: `Bearer ${token}`,
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('should proceed to block when bearer token is malformed or invalid', async () => {
    const secret = 'jwt-test-secret';
    configService.get.mockReturnValue(secret);
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: null,
    });

    const context = createMockContext('/bins', undefined, {
      authorization: 'Bearer invalid.token.payload',
    });

    await expect(guard.canActivate(context)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('should handle non-string or empty authorization header during maintenance mode', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance under way',
      estimatedEndTime: null,
    });

    const contextWithEmpty = createMockContext('/bins', undefined, {
      authorization: 'Bearer   ',
    });
    await expect(guard.canActivate(contextWithEmpty)).rejects.toThrow(
      ServiceUnavailableException,
    );

    const contextWithoutHeaders = {
      switchToHttp: () => ({
        getRequest: () => ({ path: '/bins', headers: null }),
      }),
    } as unknown as ExecutionContext;
    await expect(guard.canActivate(contextWithoutHeaders)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('should block public endpoints when enablePublicApi is false', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: false,
      maintenanceMessage: 'System ok',
      estimatedEndTime: null,
    });
    settingsService.isPublicApiEnabled.mockResolvedValue(false);

    const context = createMockContext('/public/bins');

    await expect(guard.canActivate(context)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('should allow CORS OPTIONS preflight request', async () => {
    const request = {
      method: 'OPTIONS',
      path: '/bins',
      url: '/bins',
      headers: {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should allow Swagger docs even during maintenance mode', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: true,
      maintenanceMessage: 'Platform maintenance',
      estimatedEndTime: null,
    });

    const context = createMockContext('/api-docs');
    const result = await guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should require x-api-version header when configured', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: false,
      maintenanceMessage: 'System ok',
      estimatedEndTime: null,
    });
    settingsService.isApiVersionHeaderRequired = jest
      .fn()
      .mockResolvedValue(true);

    const requestWithoutHeader = {
      path: '/bins',
      url: '/bins',
      headers: {},
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => requestWithoutHeader }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(context)).rejects.toThrow(
      'API version header (x-api-version) is required',
    );
  });

  it('should allow request when x-api-version header is provided (including case-insensitive)', async () => {
    settingsService.getPublicMaintenance.mockResolvedValue({
      isMaintenanceMode: false,
      maintenanceMessage: 'System ok',
      estimatedEndTime: null,
    });
    settingsService.isApiVersionHeaderRequired = jest
      .fn()
      .mockResolvedValue(true);

    const requestWithHeader = {
      path: '/bins',
      url: '/bins',
      headers: { 'x-api-version': '1.0' },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => requestWithHeader }),
    } as unknown as ExecutionContext;

    expect(await guard.canActivate(context)).toBe(true);

    const requestWithUpperHeader = {
      path: '/bins',
      url: '/bins',
      headers: { 'X-Api-Version': '2.0' },
    };
    const contextUpper = {
      switchToHttp: () => ({ getRequest: () => requestWithUpperHeader }),
    } as unknown as ExecutionContext;

    expect(await guard.canActivate(contextUpper)).toBe(true);
  });

  describe('gateway heartbeats and maintenance bypass', () => {
    beforeEach(() => {
      settingsService.getPublicMaintenance.mockResolvedValue({
        isMaintenanceMode: true,
        maintenanceMessage: 'Platform maintenance under way',
        estimatedEndTime: '2026-09-12T18:00:00.000Z',
      });
    });

    it('should allow POST /gateways/heartbeat during maintenance mode', async () => {
      const context = createMockContext(
        '/gateways/heartbeat',
        undefined,
        {},
        'POST',
      );
      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(settingsService.getPublicMaintenance).not.toHaveBeenCalled();
    });

    it('should allow POST /gateways/:id/heartbeat during maintenance mode', async () => {
      const context = createMockContext(
        '/gateways/123e4567-e89b-12d3-a456-426614174000/heartbeat',
        undefined,
        {},
        'POST',
      );
      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(settingsService.getPublicMaintenance).not.toHaveBeenCalled();
    });

    it('should allow routes decorated with @BypassMaintenance() during maintenance mode', async () => {
      reflector.getAllAndOverride.mockReturnValue(true);

      const context = createMockContext('/any-exempted-machine-route');
      const result = await guard.canActivate(context);

      expect(result).toBe(true);
      expect(reflector.getAllAndOverride).toHaveBeenCalledWith(
        BYPASS_MAINTENANCE_KEY,
        expect.any(Array),
      );
      expect(settingsService.getPublicMaintenance).not.toHaveBeenCalled();
    });

    it('should block non-heartbeat gateway routes during maintenance mode for regular users', async () => {
      const getContext = createMockContext(
        '/gateways',
        UserRole.OWNER,
        {},
        'GET',
      );
      await expect(guard.canActivate(getContext)).rejects.toThrow(
        ServiceUnavailableException,
      );

      const postContext = createMockContext(
        '/gateways',
        UserRole.SUB_ADMIN,
        {},
        'POST',
      );
      await expect(guard.canActivate(postContext)).rejects.toThrow(
        ServiceUnavailableException,
      );

      const deleteContext = createMockContext(
        '/gateways/123e4567-e89b-12d3-a456-426614174000',
        UserRole.SUB_ADMIN,
        {},
        'DELETE',
      );
      await expect(guard.canActivate(deleteContext)).rejects.toThrow(
        ServiceUnavailableException,
      );
    });
  });
});
