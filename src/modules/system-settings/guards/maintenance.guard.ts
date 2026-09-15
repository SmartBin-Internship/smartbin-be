import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ServiceUnavailableException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import * as jwt from 'jsonwebtoken';
import { SystemSettingsService } from '../system-settings.service';
import { UserRole } from '../../users/entities/user.entity';
import { BYPASS_MAINTENANCE_KEY } from '../../../common/decorators/bypass-maintenance.decorator';

interface AuthenticatedRequest extends Request {
  user?: {
    userId?: string;
    role?: string;
  };
}

@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(
    private readonly settingsService: SystemSettingsService,
    @Optional() private readonly configService?: ConfigService,
    @Optional() private readonly reflector?: Reflector,
  ) {}

  private extractTokenFromRequest(request: Request): string | null {
    if (!request?.headers) return null;
    const authHeader =
      request.headers.authorization ||
      (request.headers.Authorization as string);
    if (typeof authHeader !== 'string') return null;
    const token = authHeader.replace(/^(Bearer\s+)+/i, '').trim();
    return token || null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const path = request?.path || request?.url || '';

    // Always allow CORS preflight requests
    if (request?.method === 'OPTIONS') {
      return true;
    }

    // Allow routes explicitly marked with @BypassMaintenance()
    if (
      this.reflector &&
      typeof context.getHandler === 'function' &&
      this.reflector.getAllAndOverride<boolean>(BYPASS_MAINTENANCE_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }

    // Always allow checking maintenance status, logging in, static files, swagger docs, and machine gateway heartbeats
    const cleanPath = path.split('?')[0].replace(/\/+$/, '');
    const isGatewayHeartbeat =
      (!request?.method || request.method === 'POST') &&
      /(?:^|\/)gateways(?:\/[^/]+)?\/heartbeat$/.test(cleanPath);

    if (
      path.includes('/settings/public/maintenance') ||
      path.endsWith('/auth/login') ||
      path.includes('/auth/login') ||
      path.includes('/api-docs') ||
      path.startsWith('/uploads') ||
      path === '/favicon.ico' ||
      isGatewayHeartbeat
    ) {
      return true;
    }

    const maintenance = await this.settingsService.getPublicMaintenance();

    if (maintenance.isMaintenanceMode) {
      // Super Admin accounts bypass maintenance mode to administer the platform
      if (request.user?.role === UserRole.SUPER_ADMIN) {
        return true;
      }

      // If global guard runs before route-level JwtAuthGuard, inspect token directly
      const token = this.extractTokenFromRequest(request);
      if (token) {
        try {
          const secret = this.configService?.get<string>('JWT_SECRET');
          const decoded = (
            secret ? jwt.verify(token, secret) : jwt.decode(token)
          ) as { sub?: string; role?: string } | null;

          if (decoded?.role === UserRole.SUPER_ADMIN) {
            request.user = {
              userId: decoded.sub,
              role: decoded.role,
            };
            return true;
          }
        } catch {
          // Invalid or expired token - proceed to maintenance block
        }
      }

      throw new ServiceUnavailableException({
        statusCode: 503,
        message: maintenance.maintenanceMessage,
        estimatedEndTime: maintenance.estimatedEndTime,
      });
    }

    // Public API availability check
    if (path.startsWith('/public') || path.includes('/public/')) {
      const isPublicApiEnabled =
        await this.settingsService.isPublicApiEnabled();
      if (!isPublicApiEnabled) {
        throw new ServiceUnavailableException(
          'Public API is currently disabled by administrator',
        );
      }
    }

    // API Version Header check
    const isApiVersionRequired =
      typeof this.settingsService.isApiVersionHeaderRequired === 'function'
        ? await this.settingsService.isApiVersionHeaderRequired()
        : false;

    if (isApiVersionRequired) {
      const versionHeader =
        request.headers?.['x-api-version'] ||
        request.headers?.['X-Api-Version'];
      if (!versionHeader) {
        throw new BadRequestException(
          'API version header (x-api-version) is required',
        );
      }
    }

    return true;
  }
}
