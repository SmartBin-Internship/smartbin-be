import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

/**
 * Extract machine API key from HTTP headers (x-api-key, Bearer token, x-gateway-key, etc.)
 */
export function extractMachineApiKey(
  headers?: Record<string, string | string[] | undefined>,
): string | undefined {
  if (!headers) {
    return undefined;
  }

  const rawApiKey =
    headers['x-api-key'] ||
    headers['X-API-KEY'] ||
    headers['x-chirpstack-key'] ||
    headers['x-gateway-key'] ||
    headers['x-gateway-api-key'];

  const apiKey = Array.isArray(rawApiKey) ? rawApiKey[0] : rawApiKey;
  let providedKey = apiKey?.trim();

  if (!providedKey) {
    const rawAuth = headers['authorization'] || headers['Authorization'];
    const authHeader = (Array.isArray(rawAuth) ? rawAuth[0] : rawAuth)?.trim();
    if (authHeader) {
      if (
        authHeader.startsWith('Bearer ') ||
        authHeader.startsWith('ApiKey ') ||
        authHeader.startsWith('Api-Key ') ||
        authHeader.startsWith('apikey ')
      ) {
        providedKey = authHeader.substring(authHeader.indexOf(' ') + 1).trim();
      }
    }
  }

  return providedKey;
}

/**
 * Retrieve configured machine API keys.
 * Supports CHIRPSTACK_API_KEY, GATEWAY_API_KEY, and CHIRPSTACK_API_TOKEN.
 */
export function getConfiguredMachineApiKeys(
  configService?: ConfigService,
): string[] {
  const getVal = (key: string): string => {
    const fromConfig = configService?.get<string>(key);
    if (fromConfig !== undefined) {
      return fromConfig.trim();
    }
    return (process.env[key] || '').trim();
  };

  const chirpstackKey = getVal('CHIRPSTACK_API_KEY');
  const gatewayKey = getVal('GATEWAY_API_KEY');
  const chirpstackToken = getVal('CHIRPSTACK_API_TOKEN');

  return Array.from(
    new Set([chirpstackKey, gatewayKey, chirpstackToken].filter(Boolean)),
  );
}

/**
 * Validate provided machine API key against configured server keys.
 * Fails closed if no machine keys are configured or if key is missing/invalid.
 */
export function validateChirpstackApiKey(
  providedKey: string | undefined,
  configService?: ConfigService,
): boolean {
  const validKeys = getConfiguredMachineApiKeys(configService);

  // Fail-closed: If no machine key is configured on the server, reject all requests
  if (validKeys.length === 0) {
    throw new UnauthorizedException(
      'Machine API key is not configured on the server',
    );
  }

  if (!providedKey || !validKeys.includes(providedKey)) {
    throw new UnauthorizedException(
      'Missing or invalid machine API key for ChirpStack integration',
    );
  }

  return true;
}

@Injectable()
export class ChirpstackApiKeyGuard implements CanActivate {
  constructor(private readonly configService?: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const providedKey = extractMachineApiKey(request.headers);
    return validateChirpstackApiKey(providedKey, this.configService);
  }
}
