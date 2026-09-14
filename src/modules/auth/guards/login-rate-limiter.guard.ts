import {
  Injectable,
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request, Response } from 'express';
import { BoundedCache } from '../../../common/utils/bounded-cache.util';

export interface LoginRateLimiterOptions {
  limit?: number; // max requests per window
  ttlSeconds?: number; // window size in seconds
  maxTrackedIps?: number; // bounded cache capacity
}

@Injectable()
export class LoginRateLimiterGuard implements CanActivate {
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly cache: BoundedCache<string, number[]>;

  constructor(
    @Optional() configService?: ConfigService,
    @Optional() options?: LoginRateLimiterOptions,
  ) {
    const envLimit = configService?.get<string>('LOGIN_RATE_LIMIT_MAX');
    const envTtl = configService?.get<string>('LOGIN_RATE_LIMIT_TTL');

    this.limit = options?.limit ?? (envLimit ? parseInt(envLimit, 10) : 10);
    const ttlSeconds =
      options?.ttlSeconds ?? (envTtl ? parseInt(envTtl, 10) : 60);
    this.windowMs = ttlSeconds * 1000;

    this.cache = new BoundedCache<string, number[]>({
      maxEntries: options?.maxTrackedIps ?? 10_000,
      defaultTtlMs: this.windowMs,
    });
  }

  /**
   * Resolve client IP strictly via Express request.ip, which respects configured trusted proxies.
   * Direct inspection of unvalidated X-Forwarded-For or X-Real-IP headers from untrusted peers
   * is intentionally avoided to prevent IP spoofing attacks.
   */
  private extractClientIp(request: Request): string {
    return request.ip || request.socket?.remoteAddress || 'unknown-ip';
  }

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const ip = this.extractClientIp(request);
    const now = Date.now();

    const existingTimestamps = this.cache.get(ip) || [];
    // Retain only timestamps within sliding window
    const windowStart = now - this.windowMs;
    const activeTimestamps = existingTimestamps.filter(
      (ts) => ts > windowStart,
    );

    if (activeTimestamps.length >= this.limit) {
      const oldestTimestamp = activeTimestamps[0];
      const retryAfter = Math.max(
        1,
        Math.ceil((oldestTimestamp + this.windowMs - now) / 1000),
      );

      if (response && typeof response.setHeader === 'function') {
        response.setHeader('Retry-After', retryAfter.toString());
      }

      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: `Too many login attempts from this IP. Please try again after ${retryAfter} second(s).`,
          retryAfter,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    activeTimestamps.push(now);
    this.cache.set(ip, activeTimestamps, this.windowMs);

    return true;
  }

  /**
   * Helper to manually reset limits for testing or administrator actions
   */
  resetLimit(ip: string): void {
    this.cache.delete(ip);
  }

  /**
   * Helper to inspect current tracking state
   */
  getTrackedCount(): number {
    return this.cache.size;
  }
}
