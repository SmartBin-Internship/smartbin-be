import { SetMetadata } from '@nestjs/common';
import {
  ActivityAction,
  ActivityResource,
} from '../enums/activity-action.enum';

export const AUDIT_LOG_METADATA_KEY = 'AUDIT_LOG_METADATA';

export interface AuditLogOptions {
  resource: ActivityResource | string;
  action: ActivityAction | string;
  details?: string;
  extractResourceId?: (req: unknown) => string | undefined;
  extractDistrict?: (req: unknown) => string | undefined;
}

export const AuditLog = (options: AuditLogOptions) =>
  SetMetadata(AUDIT_LOG_METADATA_KEY, options);
