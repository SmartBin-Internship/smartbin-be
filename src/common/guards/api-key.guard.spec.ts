import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';
import { ConfigService } from '@nestjs/config';

describe('ApiKeyGuard', () => {
  let guard: ApiKeyGuard;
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
        if (key === 'GATEWAY_API_KEY') return 'test-gateway-api-key';
        return undefined;
      }),
    };
    guard = new ApiKeyGuard(mockConfigService as ConfigService);
  });

  it('should allow access when valid x-api-key header is provided', () => {
    const context = createMockExecutionContext({
      'x-api-key': 'test-gateway-api-key',
    });

    const result = guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should allow access when valid X-API-KEY header is provided', () => {
    const context = createMockExecutionContext({
      'X-API-KEY': 'test-gateway-api-key',
    });

    const result = guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should allow access when valid Authorization: ApiKey header is provided', () => {
    const context = createMockExecutionContext({
      authorization: 'ApiKey test-gateway-api-key',
    });

    const result = guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should allow access when valid Authorization: Bearer header is provided', () => {
    const context = createMockExecutionContext({
      authorization: 'Bearer test-gateway-api-key',
    });

    const result = guard.canActivate(context);
    expect(result).toBe(true);
  });

  it('should throw UnauthorizedException and fail closed when GATEWAY_API_KEY is unset', () => {
    const guardNoConfig = new ApiKeyGuard();
    const oldEnv = process.env.GATEWAY_API_KEY;
    delete process.env.GATEWAY_API_KEY;

    try {
      const context = createMockExecutionContext({
        'x-api-key': 'some-arbitrary-key',
      });

      expect(() => guardNoConfig.canActivate(context)).toThrow(
        UnauthorizedException,
      );
      expect(() => guardNoConfig.canActivate(context)).toThrow(
        'Gateway API key is not configured on the server',
      );
    } finally {
      if (oldEnv !== undefined) {
        process.env.GATEWAY_API_KEY = oldEnv;
      }
    }
  });

  it('should throw UnauthorizedException and fail closed when GATEWAY_API_KEY is empty string or whitespace', () => {
    const emptyConfigService: Partial<ConfigService> = {
      get: jest.fn().mockReturnValue('   '),
    };
    const guardEmptyConfig = new ApiKeyGuard(
      emptyConfigService as ConfigService,
    );
    const oldEnv = process.env.GATEWAY_API_KEY;
    delete process.env.GATEWAY_API_KEY;

    try {
      const context = createMockExecutionContext({
        'x-api-key': 'test-gateway-api-key',
      });

      expect(() => guardEmptyConfig.canActivate(context)).toThrow(
        UnauthorizedException,
      );
      expect(() => guardEmptyConfig.canActivate(context)).toThrow(
        'Gateway API key is not configured on the server',
      );
    } finally {
      if (oldEnv !== undefined) {
        process.env.GATEWAY_API_KEY = oldEnv;
      }
    }
  });

  it('should allow access using process.env.GATEWAY_API_KEY when configService is absent', () => {
    const guardNoConfig = new ApiKeyGuard();
    const oldEnv = process.env.GATEWAY_API_KEY;
    process.env.GATEWAY_API_KEY = 'env-gateway-key';

    try {
      const context = createMockExecutionContext({
        'x-api-key': 'env-gateway-key',
      });

      const result = guardNoConfig.canActivate(context);
      expect(result).toBe(true);
    } finally {
      if (oldEnv !== undefined) {
        process.env.GATEWAY_API_KEY = oldEnv;
      } else {
        delete process.env.GATEWAY_API_KEY;
      }
    }
  });

  it('should throw UnauthorizedException when API key header is missing', () => {
    const context = createMockExecutionContext({});

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context)).toThrow(
      'Missing API key. Provide a valid machine API key in the "x-api-key" header.',
    );
  });

  it('should throw UnauthorizedException when API key is invalid', () => {
    const context = createMockExecutionContext({
      'x-api-key': 'wrong-api-key',
    });

    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context)).toThrow(
      'Invalid machine API key provided',
    );
  });
});
