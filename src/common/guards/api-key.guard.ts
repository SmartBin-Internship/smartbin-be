import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly configService?: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    const rawApiKey =
      request.headers['x-api-key'] ||
      request.headers['X-API-KEY'] ||
      request.headers['x-gateway-key'] ||
      request.headers['x-gateway-api-key'];

    let apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;

    if (!apiKey && request.headers.authorization) {
      const authHeader = request.headers.authorization.trim();
      if (
        authHeader.startsWith('Bearer ') ||
        authHeader.startsWith('ApiKey ') ||
        authHeader.startsWith('Api-Key ') ||
        authHeader.startsWith('apikey ')
      ) {
        apiKey = authHeader.substring(authHeader.indexOf(' ') + 1).trim();
      }
    }

    if (!apiKey) {
      throw new UnauthorizedException(
        'Missing API key. Provide a valid machine API key in the "x-api-key" header.',
      );
    }

    const expectedApiKey =
      this.configService?.get<string>('GATEWAY_API_KEY') ||
      process.env.GATEWAY_API_KEY;

    if (!expectedApiKey || !expectedApiKey.trim()) {
      throw new UnauthorizedException(
        'Gateway API key is not configured on the server',
      );
    }

    if (apiKey !== expectedApiKey) {
      throw new UnauthorizedException('Invalid machine API key provided');
    }

    return true;
  }
}
