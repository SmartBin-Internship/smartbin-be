import { SetMetadata } from '@nestjs/common';

export const BYPASS_MAINTENANCE_KEY = 'bypassMaintenance';

/**
 * Decorator to exempt specific endpoints (e.g. machine-ingestion routes, gateway heartbeats)
 * from being blocked with HTTP 503 when the system is in maintenance mode.
 */
export const BypassMaintenance = () =>
  SetMetadata(BYPASS_MAINTENANCE_KEY, true);
