import { ConfigService } from '@nestjs/config';

/**
 * Default gateway heartbeat timeout: 15 minutes (900 seconds / 900,000 ms).
 * Must be greater than the default 10-minute ChirpStack sync cycle (600 seconds)
 * to avoid false offline/online flapping alerts when unconfigured.
 */
export const DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = 900; // 15 minutes
export const DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS =
  DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS * 1000;

/**
 * Resolves the configured gateway heartbeat timeout in milliseconds.
 * Checks ConfigService and environment variables in the following order:
 * 1. GATEWAY_HEARTBEAT_TIMEOUT_SECONDS
 * 2. GATEWAY_HEARTBEAT_TIMEOUT
 * Falls back to DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS (15 minutes).
 */
export function getGatewayHeartbeatTimeoutMs(
  configService?: ConfigService,
): number {
  const fromConfig =
    configService?.get<number>('GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') ??
    configService?.get<number>('GATEWAY_HEARTBEAT_TIMEOUT');

  if (typeof fromConfig === 'number' && !isNaN(fromConfig) && fromConfig > 0) {
    return fromConfig * 1000;
  }

  const rawEnv =
    process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS ||
    process.env.GATEWAY_HEARTBEAT_TIMEOUT;

  if (rawEnv) {
    const parsed = parseInt(rawEnv, 10);
    if (!isNaN(parsed) && parsed > 0) {
      return parsed * 1000;
    }
  }

  return DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS;
}
