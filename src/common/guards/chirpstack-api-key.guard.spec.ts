import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ChirpstackApiKeyGuard,
  extractMachineApiKey,
  getConfiguredMachineApiKeys,
  validateChirpstackApiKey,
} from './chirpstack-api-key.guard';

describe('ChirpstackApiKeyGuard', () => {
  let guard: ChirpstackApiKeyGuard;
  let mockConfigService: Partial<ConfigService>;

  const createMockExecutionContext = (
    headers: Record<string, string | string[] | undefined>,
  ): ExecutionContext => {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          headers,
        }),
      }),
    } as unknown as ExecutionContext;
  };

  beforeEach(() => {
    mockConfigService = {
      get: jest.fn().mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_API_KEY') return 'test-chirpstack-key';
        return undefined;
      }),
    };
    guard = new ChirpstackApiKeyGuard(mockConfigService as ConfigService);
  });

  describe('Fail closed when unconfigured', () => {
    it('should throw UnauthorizedException and fail closed when neither key is configured', () => {
      const unconfiguredConfigService: Partial<ConfigService> = {
        get: jest.fn().mockReturnValue(undefined),
      };
      const guardNoKey = new ChirpstackApiKeyGuard(
        unconfiguredConfigService as ConfigService,
      );
      const oldCs = process.env.CHIRPSTACK_API_KEY;
      const oldGw = process.env.GATEWAY_API_KEY;
      const oldToken = process.env.CHIRPSTACK_API_TOKEN;
      delete process.env.CHIRPSTACK_API_KEY;
      delete process.env.GATEWAY_API_KEY;
      delete process.env.CHIRPSTACK_API_TOKEN;

      try {
        const context = createMockExecutionContext({});
        expect(() => guardNoKey.canActivate(context)).toThrow(
          UnauthorizedException,
        );
        expect(() => guardNoKey.canActivate(context)).toThrow(
          'Machine API key is not configured on the server',
        );
      } finally {
        if (oldCs !== undefined) process.env.CHIRPSTACK_API_KEY = oldCs;
        if (oldGw !== undefined) process.env.GATEWAY_API_KEY = oldGw;
        if (oldToken !== undefined) process.env.CHIRPSTACK_API_TOKEN = oldToken;
      }
    });

    it('should throw UnauthorizedException and fail closed when keys are empty strings or whitespace', () => {
      const emptyConfigService: Partial<ConfigService> = {
        get: jest.fn().mockImplementation(() => '   '),
      };
      const guardEmptyKey = new ChirpstackApiKeyGuard(
        emptyConfigService as ConfigService,
      );
      const oldCs = process.env.CHIRPSTACK_API_KEY;
      const oldGw = process.env.GATEWAY_API_KEY;
      const oldToken = process.env.CHIRPSTACK_API_TOKEN;
      delete process.env.CHIRPSTACK_API_KEY;
      delete process.env.GATEWAY_API_KEY;
      delete process.env.CHIRPSTACK_API_TOKEN;

      try {
        const context = createMockExecutionContext({
          'x-api-key': 'some-client-key',
        });
        expect(() => guardEmptyKey.canActivate(context)).toThrow(
          UnauthorizedException,
        );
        expect(() => guardEmptyKey.canActivate(context)).toThrow(
          'Machine API key is not configured on the server',
        );
      } finally {
        if (oldCs !== undefined) process.env.CHIRPSTACK_API_KEY = oldCs;
        if (oldGw !== undefined) process.env.GATEWAY_API_KEY = oldGw;
        if (oldToken !== undefined) process.env.CHIRPSTACK_API_TOKEN = oldToken;
      }
    });
  });

  describe('When only GATEWAY_API_KEY is configured', () => {
    let gwGuard: ChirpstackApiKeyGuard;

    beforeEach(() => {
      const gwConfigService: Partial<ConfigService> = {
        get: jest.fn().mockImplementation((key: string) => {
          if (key === 'GATEWAY_API_KEY') return 'test-gateway-key';
          return undefined;
        }),
      };
      gwGuard = new ChirpstackApiKeyGuard(gwConfigService as ConfigService);
    });

    it('should allow access when valid x-api-key header matches GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'test-gateway-key',
      });
      expect(gwGuard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid X-API-KEY header matches GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        'X-API-KEY': 'test-gateway-key',
      });
      expect(gwGuard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid x-gateway-key matches GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        'x-gateway-key': 'test-gateway-key',
      });
      expect(gwGuard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid Authorization Bearer header matches GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        authorization: 'Bearer test-gateway-key',
      });
      expect(gwGuard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid Authorization ApiKey header matches GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        authorization: 'ApiKey test-gateway-key',
      });
      expect(gwGuard.canActivate(context)).toBe(true);
    });

    it('should throw UnauthorizedException when request is anonymous', () => {
      const context = createMockExecutionContext({});
      expect(() => gwGuard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => gwGuard.canActivate(context)).toThrow(
        'Missing or invalid machine API key for ChirpStack integration',
      );
    });

    it('should throw UnauthorizedException when provided key does not match GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'wrong-key',
      });
      expect(() => gwGuard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => gwGuard.canActivate(context)).toThrow(
        'Missing or invalid machine API key for ChirpStack integration',
      );
    });
  });

  describe('When only CHIRPSTACK_API_KEY is configured', () => {
    it('should allow access when valid x-api-key header is provided', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'test-chirpstack-key',
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid X-API-KEY header is provided', () => {
      const context = createMockExecutionContext({
        'X-API-KEY': 'test-chirpstack-key',
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid Authorization Bearer header is provided', () => {
      const context = createMockExecutionContext({
        authorization: 'Bearer test-chirpstack-key',
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it('should allow access when valid Authorization ApiKey header is provided', () => {
      const context = createMockExecutionContext({
        authorization: 'ApiKey test-chirpstack-key',
      });
      expect(guard.canActivate(context)).toBe(true);
    });

    it('should throw UnauthorizedException when API key header is missing', () => {
      const context = createMockExecutionContext({});
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(context)).toThrow(
        'Missing or invalid machine API key for ChirpStack integration',
      );
    });

    it('should throw UnauthorizedException when API key is invalid', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'wrong-key',
      });
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
      expect(() => guard.canActivate(context)).toThrow(
        'Missing or invalid machine API key for ChirpStack integration',
      );
    });
  });

  describe('When both CHIRPSTACK_API_KEY and GATEWAY_API_KEY are configured', () => {
    let dualGuard: ChirpstackApiKeyGuard;

    beforeEach(() => {
      const dualConfigService: Partial<ConfigService> = {
        get: jest.fn().mockImplementation((key: string) => {
          if (key === 'CHIRPSTACK_API_KEY') return 'test-chirpstack-key';
          if (key === 'GATEWAY_API_KEY') return 'test-gateway-key';
          return undefined;
        }),
      };
      dualGuard = new ChirpstackApiKeyGuard(dualConfigService as ConfigService);
    });

    it('should allow access with CHIRPSTACK_API_KEY', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'test-chirpstack-key',
      });
      expect(dualGuard.canActivate(context)).toBe(true);
    });

    it('should allow access with GATEWAY_API_KEY', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'test-gateway-key',
      });
      expect(dualGuard.canActivate(context)).toBe(true);
    });

    it('should throw UnauthorizedException with wrong key', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'wrong-key',
      });
      expect(() => dualGuard.canActivate(context)).toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('When CHIRPSTACK_API_TOKEN is configured', () => {
    let tokenGuard: ChirpstackApiKeyGuard;

    beforeEach(() => {
      const tokenConfigService: Partial<ConfigService> = {
        get: jest.fn().mockImplementation((key: string) => {
          if (key === 'CHIRPSTACK_API_TOKEN') return 'jwt-chirpstack-token';
          return undefined;
        }),
      };
      tokenGuard = new ChirpstackApiKeyGuard(
        tokenConfigService as ConfigService,
      );
    });

    it('should allow access when Authorization Bearer matches CHIRPSTACK_API_TOKEN', () => {
      const context = createMockExecutionContext({
        authorization: 'Bearer jwt-chirpstack-token',
      });
      expect(tokenGuard.canActivate(context)).toBe(true);
    });

    it('should allow access when x-api-key matches CHIRPSTACK_API_TOKEN', () => {
      const context = createMockExecutionContext({
        'x-api-key': 'jwt-chirpstack-token',
      });
      expect(tokenGuard.canActivate(context)).toBe(true);
    });
  });

  describe('Fallback to process.env when ConfigService is absent', () => {
    it('should authenticate using process.env.GATEWAY_API_KEY', () => {
      const noConfigGuard = new ChirpstackApiKeyGuard();
      const oldGw = process.env.GATEWAY_API_KEY;
      const oldCs = process.env.CHIRPSTACK_API_KEY;
      delete process.env.CHIRPSTACK_API_KEY;
      process.env.GATEWAY_API_KEY = 'env-gateway-key';

      try {
        const context = createMockExecutionContext({
          'x-api-key': 'env-gateway-key',
        });
        expect(noConfigGuard.canActivate(context)).toBe(true);
      } finally {
        if (oldGw !== undefined) process.env.GATEWAY_API_KEY = oldGw;
        else delete process.env.GATEWAY_API_KEY;
        if (oldCs !== undefined) process.env.CHIRPSTACK_API_KEY = oldCs;
      }
    });
  });

  describe('Helper functions extractMachineApiKey and validateChirpstackApiKey', () => {
    it('should return undefined when no headers are provided', () => {
      expect(extractMachineApiKey(undefined)).toBeUndefined();
    });

    it('should correctly extract from x-gateway-key', () => {
      expect(extractMachineApiKey({ 'x-gateway-key': 'my-gw-key' })).toBe(
        'my-gw-key',
      );
    });

    it('should correctly list configured keys', () => {
      const cfg: Partial<ConfigService> = {
        get: jest.fn().mockImplementation((k: string) => {
          if (k === 'GATEWAY_API_KEY') return 'gw-key';
          return undefined;
        }),
      };
      const keys = getConfiguredMachineApiKeys(cfg as ConfigService);
      expect(keys).toContain('gw-key');
    });

    it('should validate successfully using validateChirpstackApiKey', () => {
      const cfg: Partial<ConfigService> = {
        get: jest.fn().mockImplementation((k: string) => {
          if (k === 'GATEWAY_API_KEY') return 'gw-key';
          return undefined;
        }),
      };
      expect(validateChirpstackApiKey('gw-key', cfg as ConfigService)).toBe(
        true,
      );
    });
  });
});
