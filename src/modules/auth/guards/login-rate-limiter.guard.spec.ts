import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { LoginRateLimiterGuard } from './login-rate-limiter.guard';

describe('LoginRateLimiterGuard', () => {
  let guard: LoginRateLimiterGuard;

  const createMockContext = (
    ip: string,
    headers: Record<string, string> = {},
  ) => {
    const mockRequest = {
      ip,
      headers: { ...headers },
      socket: { remoteAddress: ip },
    };
    const mockResponse = {
      setHeader: jest.fn(),
    };

    return {
      context: {
        switchToHttp: () => ({
          getRequest: () => mockRequest,
          getResponse: () => mockResponse,
        }),
      } as unknown as ExecutionContext,
      mockResponse,
    };
  };

  beforeEach(() => {
    guard = new LoginRateLimiterGuard(undefined, {
      limit: 3,
      ttlSeconds: 60,
      maxTrackedIps: 10,
    });
  });

  it('should allow requests within limit', () => {
    const { context } = createMockContext('1.2.3.4');

    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should throw HttpException 429 when limit is exceeded and set Retry-After header', () => {
    const { context, mockResponse } = createMockContext('1.2.3.4');

    guard.canActivate(context);
    guard.canActivate(context);
    guard.canActivate(context);

    try {
      guard.canActivate(context);
      fail('Expected HttpException 429 to be thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      const httpErr = err as HttpException;
      expect(httpErr.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      const res = httpErr.getResponse() as Record<string, unknown>;
      expect(res.statusCode).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(res.message).toContain('Too many login attempts from this IP');
      expect(mockResponse.setHeader).toHaveBeenCalledWith(
        'Retry-After',
        expect.any(String),
      );
    }
  });

  it('should isolate rate limits across different IP addresses', () => {
    const { context: ctx1 } = createMockContext('1.1.1.1');
    const { context: ctx2 } = createMockContext('2.2.2.2');

    // IP 1 hits limit
    guard.canActivate(ctx1);
    guard.canActivate(ctx1);
    guard.canActivate(ctx1);
    expect(() => guard.canActivate(ctx1)).toThrow(HttpException);

    // IP 2 is unaffected
    expect(guard.canActivate(ctx2)).toBe(true);
    expect(guard.canActivate(ctx2)).toBe(true);
  });

  it('should ignore untrusted x-forwarded-for headers and use request.ip resolved by Express', () => {
    // Attacker sends requests from 127.0.0.1 with spoofed X-Forwarded-For headers
    const ctx1 = createMockContext('127.0.0.1', {
      'x-forwarded-for': '203.0.113.1',
    }).context;
    const ctx2 = createMockContext('127.0.0.1', {
      'x-forwarded-for': '203.0.113.2',
    }).context;
    const ctx3 = createMockContext('127.0.0.1', {
      'x-forwarded-for': '203.0.113.3',
    }).context;
    const ctx4 = createMockContext('127.0.0.1', {
      'x-forwarded-for': '203.0.113.4',
    }).context;

    // All requests share request.ip '127.0.0.1' and should count against the same limit
    expect(guard.canActivate(ctx1)).toBe(true);
    expect(guard.canActivate(ctx2)).toBe(true);
    expect(guard.canActivate(ctx3)).toBe(true);

    // 4th request must be rejected even with a different X-Forwarded-For header
    expect(() => guard.canActivate(ctx4)).toThrow(HttpException);
  });

  it('should not allow spoofed x-real-ip headers to bypass rate limits', () => {
    const { context } = createMockContext('192.168.1.100', {
      'x-real-ip': '10.0.0.1',
    });

    guard.canActivate(context);
    guard.canActivate(context);
    guard.canActivate(context);

    expect(() => guard.canActivate(context)).toThrow(HttpException);
  });

  it('should allow requests again after resetLimit is called', () => {
    const { context } = createMockContext('1.2.3.4');

    guard.canActivate(context);
    guard.canActivate(context);
    guard.canActivate(context);
    expect(() => guard.canActivate(context)).toThrow(HttpException);

    guard.resetLimit('1.2.3.4');
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should enforce bounded cache size under unique IP spam', () => {
    const smallGuard = new LoginRateLimiterGuard(undefined, {
      limit: 5,
      ttlSeconds: 60,
      maxTrackedIps: 3,
    });

    // Spam 5 different IPs
    for (let i = 1; i <= 5; i++) {
      const { context } = createMockContext(`10.0.0.${i}`);
      smallGuard.canActivate(context);
    }

    // Size must not exceed maxTrackedIps (3)
    expect(smallGuard.getTrackedCount()).toBeLessThanOrEqual(3);
  });
});
