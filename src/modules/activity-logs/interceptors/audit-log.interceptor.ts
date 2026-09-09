import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Logger,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from } from 'rxjs';
import { concatMap, catchError } from 'rxjs/operators';
import { Request } from 'express';
import { DataSource } from 'typeorm';
import {
  AUDIT_LOG_METADATA_KEY,
  AuditLogOptions,
} from '../decorators/audit-log.decorator';
import { ActivityLogsService } from '../activity-logs.service';
import {
  ActivityAction,
  ActivityResource,
  ActivityStatus,
} from '../enums/activity-action.enum';
import {
  getCanonicalDistrictVariants,
  isMatchingDistrict,
} from '../../../common/utils/district-jurisdiction.util';
import { UserRole } from '../../users/entities/user.entity';
import { AlertType } from '../../../common/enums/alert-type.enum';

interface AuthenticatedUser {
  userId?: string;
  id?: string;
  name?: string;
  email?: string;
  role?: string;
  district?: string | null;
}

function hasDistrictPermission(
  user: AuthenticatedUser | undefined,
  targetDistrict: string | null | undefined,
): boolean {
  if (!user || user.role === UserRole.SUPER_ADMIN) {
    return true;
  }
  if (user.role === UserRole.SUB_ADMIN) {
    if (!user.district || !targetDistrict) {
      return false;
    }
    return isMatchingDistrict(user.district, targetDistrict);
  }
  return true;
}

interface AuditRequest extends Request {
  user?: AuthenticatedUser;
}

interface TargetResourceInfo {
  resourceId: string | null;
  district: string | null;
  details?: string;
  extraMeta?: Record<string, unknown>;
}

function sanitizeMetadata(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map((item: unknown) => sanitizeMetadata(item));
  }
  const obj = data as Record<string, unknown>;
  const clone: Record<string, unknown> = {};
  const sensitiveKeys = [
    'password',
    'passwordhash',
    'token',
    'refreshtoken',
    'apikey',
    'secret',
    'authorization',
  ];

  for (const [key, value] of Object.entries(obj)) {
    if (sensitiveKeys.some((s) => key.toLowerCase().includes(s))) {
      clone[key] = '***REDACTED***';
    } else if (value !== null && typeof value === 'object') {
      clone[key] = sanitizeMetadata(value);
    } else {
      clone[key] = value;
    }
  }
  return clone;
}

function extractSyncDistrict(
  bodyRecord: Record<string, unknown>,
  responseData: unknown,
): string | null {
  if (responseData && typeof responseData === 'object') {
    const resObj = responseData as Record<string, unknown>;
    if (typeof resObj.district === 'string' && resObj.district.trim()) {
      return resObj.district.trim();
    }
    const binObj = resObj.bin as Record<string, unknown> | undefined;
    if (
      binObj &&
      typeof binObj.district === 'string' &&
      binObj.district.trim()
    ) {
      return binObj.district.trim();
    }
    const gwObj = resObj.gateway as Record<string, unknown> | undefined;
    if (gwObj && typeof gwObj.district === 'string' && gwObj.district.trim()) {
      return gwObj.district.trim();
    }
  }

  if (typeof bodyRecord.district === 'string' && bodyRecord.district.trim()) {
    return bodyRecord.district.trim();
  }

  return null;
}

function isSameResource(
  resource: ActivityResource | string,
  target: ActivityResource,
): boolean {
  return (resource as ActivityResource) === target;
}

/**
 * Derive the district of a single affected resource (bin, gateway, alert).
 * Precedence:
 * 1. Custom extractor
 * 2. Response entity (responseData.district or responseData.bin.district)
 * 3. Mutation body (if it explicitly creates/updates resource district)
 * 4. Database lookup via DataSource
 * (Never falls back to user.district to avoid cross-district audit leakage)
 */
async function resolveSingleTargetDistrict(
  resource: ActivityResource | string,
  resourceId: string | null | undefined,
  bodyRecord: Record<string, unknown>,
  responseData: unknown,
  dataSource?: DataSource,
): Promise<string | null> {
  // 1. Check response payload
  if (responseData && typeof responseData === 'object') {
    const resObj = responseData as Record<string, unknown>;
    if (typeof resObj.district === 'string' && resObj.district.trim()) {
      return resObj.district.trim();
    }
    const binObj = resObj.bin as Record<string, unknown> | undefined;
    if (
      binObj &&
      typeof binObj.district === 'string' &&
      binObj.district.trim()
    ) {
      return binObj.district.trim();
    }
    const gwObj = resObj.gateway as Record<string, unknown> | undefined;
    if (gwObj && typeof gwObj.district === 'string' && gwObj.district.trim()) {
      return gwObj.district.trim();
    }
  }

  // 2. Check if body explicitly specifies resource district (e.g. POST /bins)
  if (typeof bodyRecord.district === 'string' && bodyRecord.district.trim()) {
    return bodyRecord.district.trim();
  }

  // 3. Database lookup for target resource
  if (dataSource && resourceId) {
    try {
      if (isSameResource(resource, ActivityResource.BINS)) {
        const rawRows: unknown = await dataSource.query(
          `SELECT district FROM smart_bins WHERE id = $1 LIMIT 1`,
          [resourceId],
        );
        if (Array.isArray(rawRows) && rawRows.length > 0) {
          const first = rawRows[0] as Record<string, unknown>;
          if (typeof first?.district === 'string' && first.district.trim()) {
            return first.district.trim();
          }
        }
      } else if (isSameResource(resource, ActivityResource.GATEWAYS)) {
        const rawRows: unknown = await dataSource.query(
          `SELECT district FROM gateways WHERE id = $1 LIMIT 1`,
          [resourceId],
        );
        if (Array.isArray(rawRows) && rawRows.length > 0) {
          const first = rawRows[0] as Record<string, unknown>;
          if (typeof first?.district === 'string' && first.district.trim()) {
            return first.district.trim();
          }
        }
      } else if (isSameResource(resource, ActivityResource.ALERTS)) {
        const rawRows: unknown = await dataSource.query(
          `SELECT b.district FROM alerts a LEFT JOIN smart_bins b ON a.bin_id = b.id WHERE a.id = $1 LIMIT 1`,
          [resourceId],
        );
        if (Array.isArray(rawRows) && rawRows.length > 0) {
          const first = rawRows[0] as Record<string, unknown>;
          if (typeof first?.district === 'string' && first.district.trim()) {
            return first.district.trim();
          }
        }
      }
    } catch {
      // Graceful fallback if database lookup fails
    }
  }

  return null;
}

/**
 * Resolves multi-target items for batch/bulk operations.
 * Emits per-target records scoped to each resource's true district.
 *
 * Bug 1 Fix: Check permissions before logging anything (reject foreign district alerts for sub-admins).
 * Bug 2 Fix: Only return alerts that actually got changed (exclude ignored/unacknowledged/unresolved alerts).
 */
async function resolveMultiTargetItems(
  resource: ActivityResource | string,
  _action: ActivityAction | string,
  bodyRecord: Record<string, unknown>,
  roleLabel: string,
  user?: AuthenticatedUser,
  responseData?: unknown,
  dataSource?: DataSource,
  requestStartTime?: Date,
): Promise<TargetResourceInfo[] | null> {
  // Case A: Batch acknowledge alerts (body.ids: string[])
  const ids = Array.isArray(bodyRecord.ids)
    ? (bodyRecord.ids as unknown[]).filter(
        (id): id is string => typeof id === 'string' && id.trim() !== '',
      )
    : null;

  if (
    isSameResource(resource, ActivityResource.ALERTS) &&
    ids &&
    ids.length > 0
  ) {
    const ackCount =
      responseData && typeof responseData === 'object'
        ? (responseData as Record<string, unknown>).count
        : null;

    // Bug 2 Fix: If 0 alerts were changed, return empty (do not count ignored/failed alerts as successes)
    if (typeof ackCount === 'number' && ackCount === 0) {
      return [];
    }

    const actorUserId = user?.userId || user?.id || null;
    const effectiveLimit =
      typeof ackCount === 'number' && ackCount > 0 ? ackCount : ids.length;

    if (dataSource) {
      try {
        const queryParams: unknown[] = [ids];
        let sql = `
          SELECT a.id, b.district, a.bin_id, b.owner_id, a.type
          FROM alerts a
          LEFT JOIN smart_bins b ON a.bin_id = b.id
          WHERE a.id = ANY($1)
            AND a.is_acknowledged = true
        `;

        if (actorUserId) {
          queryParams.push(actorUserId);
          sql += ` AND a.acknowledged_by = $${queryParams.length}`;
        }

        if (requestStartTime) {
          const timeThreshold = new Date(requestStartTime.getTime() - 5000);
          queryParams.push(timeThreshold);
          sql += ` AND a.acknowledged_at >= $${queryParams.length}`;
        }

        if (user?.role === UserRole.OWNER) {
          if (actorUserId) {
            queryParams.push(actorUserId);
            sql += ` AND b.owner_id = $${queryParams.length}`;
          }
          sql += ` AND a.type != 'maintenance_requested'`;
        } else {
          sql += ` AND a.type != 'maintenance_updated'`;
        }

        if (user?.role === UserRole.SUB_ADMIN) {
          const variants = getCanonicalDistrictVariants(user.district);
          queryParams.push(variants);
          sql += ` AND LOWER(TRIM(b.district)) = ANY($${queryParams.length})`;
        }

        sql += ` ORDER BY a.acknowledged_at DESC NULLS LAST`;

        queryParams.push(effectiveLimit);
        sql += ` LIMIT $${queryParams.length}`;

        const rawRows: unknown = await dataSource.query(sql, queryParams);

        const rows: Array<{
          id: string;
          district: string | null;
          bin_id: string | null;
          owner_id: string | null;
          type: string | null;
        }> = Array.isArray(rawRows)
          ? (rawRows as Array<Record<string, unknown>>)
              .map((r) => ({
                id: typeof r.id === 'string' ? r.id : String(r.id),
                district: typeof r.district === 'string' ? r.district : null,
                bin_id: typeof r.bin_id === 'string' ? r.bin_id : null,
                owner_id: typeof r.owner_id === 'string' ? r.owner_id : null,
                type: typeof r.type === 'string' ? r.type : null,
              }))
              .filter((r) => {
                if (!hasDistrictPermission(user, r.district)) {
                  return false;
                }
                if (user?.role === UserRole.OWNER) {
                  if (actorUserId && r.owner_id && r.owner_id !== actorUserId) {
                    return false;
                  }
                  if (r.type === AlertType.MAINTENANCE_REQUESTED) {
                    return false;
                  }
                }
                return true;
              })
              .slice(0, effectiveLimit)
          : [];

        // Bug 2 Fix: Only return alerts that actually got changed (return rows, not all input ids)
        return rows.map((r) => ({
          resourceId: r.id,
          district: r.district,
          details: `${roleLabel} acknowledged alert [${r.id}]${r.district ? ` in district [${r.district}]` : ''} (batch operation)`,
          extraMeta: {
            binId: r.bin_id,
            batchOperation: 'batch-ack',
          },
        }));
      } catch {
        // Fall back below
      }
    }

    // Fallback when dataSource is not injected (unit tests)
    if (typeof ackCount === 'number' && ackCount > 0) {
      return ids
        .slice(0, ackCount)
        .map((id) => ({
          resourceId: id,
          district: null,
          details: `${roleLabel} acknowledged alert [${id}] (batch operation)`,
          extraMeta: { batchOperation: 'batch-ack' },
        }))
        .filter((target) => hasDistrictPermission(user, target.district));
    }
    return [];
  }

  // Case B: Bulk resolve alerts (body.alertIds: string[])
  const alertIds = Array.isArray(bodyRecord.alertIds)
    ? (bodyRecord.alertIds as unknown[]).filter(
        (id): id is string => typeof id === 'string' && id.trim() !== '',
      )
    : null;

  if (
    isSameResource(resource, ActivityResource.ALERTS) &&
    alertIds &&
    alertIds.length > 0
  ) {
    const resolvedCount =
      responseData && typeof responseData === 'object'
        ? (responseData as Record<string, unknown>).resolvedCount
        : null;

    // Bug 2 Fix: If 0 alerts were resolved, return empty
    if (typeof resolvedCount === 'number' && resolvedCount === 0) {
      return [];
    }

    const actorUserId = user?.userId || user?.id || null;
    const effectiveLimit =
      typeof resolvedCount === 'number' && resolvedCount > 0
        ? resolvedCount
        : alertIds.length;

    if (dataSource) {
      try {
        const queryParams: unknown[] = [alertIds];
        let sql = `
          SELECT a.id, b.district, a.bin_id, b.owner_id, a.type
          FROM alerts a
          LEFT JOIN smart_bins b ON a.bin_id = b.id
          WHERE a.id = ANY($1)
            AND a.is_resolved = true
        `;

        if (actorUserId) {
          queryParams.push(actorUserId);
          sql += ` AND a.resolved_by = $${queryParams.length}`;
        }

        if (requestStartTime) {
          const timeThreshold = new Date(requestStartTime.getTime() - 5000);
          queryParams.push(timeThreshold);
          sql += ` AND a.resolved_at >= $${queryParams.length}`;
        }

        if (user?.role === UserRole.OWNER) {
          if (actorUserId) {
            queryParams.push(actorUserId);
            sql += ` AND b.owner_id = $${queryParams.length}`;
          }
          sql += ` AND a.type != 'maintenance_requested'`;
        } else {
          sql += ` AND a.type != 'maintenance_updated' AND a.type != 'maintenance_requested'`;
        }

        if (user?.role === UserRole.SUB_ADMIN) {
          const variants = getCanonicalDistrictVariants(user.district);
          queryParams.push(variants);
          sql += ` AND LOWER(TRIM(b.district)) = ANY($${queryParams.length})`;
        }

        sql += ` ORDER BY a.resolved_at DESC NULLS LAST`;

        queryParams.push(effectiveLimit);
        sql += ` LIMIT $${queryParams.length}`;

        const rawRows: unknown = await dataSource.query(sql, queryParams);

        const rows: Array<{
          id: string;
          district: string | null;
          bin_id: string | null;
          owner_id: string | null;
          type: string | null;
        }> = Array.isArray(rawRows)
          ? (rawRows as Array<Record<string, unknown>>)
              .map((r) => ({
                id: typeof r.id === 'string' ? r.id : String(r.id),
                district: typeof r.district === 'string' ? r.district : null,
                bin_id: typeof r.bin_id === 'string' ? r.bin_id : null,
                owner_id: typeof r.owner_id === 'string' ? r.owner_id : null,
                type: typeof r.type === 'string' ? r.type : null,
              }))
              .filter((r) => {
                if (!hasDistrictPermission(user, r.district)) {
                  return false;
                }
                if (user?.role === UserRole.OWNER) {
                  if (actorUserId && r.owner_id && r.owner_id !== actorUserId) {
                    return false;
                  }
                  if (r.type === AlertType.MAINTENANCE_REQUESTED) {
                    return false;
                  }
                }
                return true;
              })
              .slice(0, effectiveLimit)
          : [];

        // Bug 2 Fix: Only return alerts that actually got resolved
        return rows.map((r) => ({
          resourceId: r.id,
          district: r.district,
          details: `${roleLabel} bulk resolved alert [${r.id}]${r.district ? ` in district [${r.district}]` : ''} (bulk operation)`,
          extraMeta: {
            binId: r.bin_id,
            batchOperation: 'bulk-resolve',
          },
        }));
      } catch {
        // Fall back below
      }
    }

    // Fallback when dataSource is not injected (unit tests)
    if (typeof resolvedCount === 'number' && resolvedCount > 0) {
      return alertIds
        .slice(0, resolvedCount)
        .map((id) => ({
          resourceId: id,
          district: null,
          details: `${roleLabel} bulk resolved alert [${id}] (bulk operation)`,
          extraMeta: { batchOperation: 'bulk-resolve' },
        }))
        .filter((target) => hasDistrictPermission(user, target.district));
    }
    return [];
  }

  // Case C: Bulk resolve alerts for an entire bin (body.binId: string)
  if (
    isSameResource(resource, ActivityResource.ALERTS) &&
    typeof bodyRecord.binId === 'string' &&
    bodyRecord.binId.trim()
  ) {
    const binId = bodyRecord.binId.trim();
    const resolvedCount =
      responseData && typeof responseData === 'object'
        ? (responseData as Record<string, unknown>).resolvedCount
        : null;

    // Bug 2 Fix: If 0 alerts were resolved on this bin, do not log success
    if (typeof resolvedCount === 'number' && resolvedCount === 0) {
      return [];
    }

    let binDistrict: string | null = null;
    let binOwnerId: string | null = null;
    if (dataSource) {
      try {
        const rawRows: unknown = await dataSource.query(
          `SELECT district, owner_id FROM smart_bins WHERE id = $1 LIMIT 1`,
          [binId],
        );
        if (Array.isArray(rawRows) && rawRows.length > 0) {
          const first = rawRows[0] as Record<string, unknown>;
          if (typeof first?.district === 'string' && first.district.trim()) {
            binDistrict = first.district.trim();
          }
          if (typeof first?.owner_id === 'string' && first.owner_id.trim()) {
            binOwnerId = first.owner_id.trim();
          }
        }
      } catch {
        // Ignore
      }
    }

    const actorUserId = user?.userId || user?.id || null;
    if (
      user?.role === UserRole.OWNER &&
      actorUserId &&
      binOwnerId &&
      binOwnerId !== actorUserId
    ) {
      return [];
    }

    // Bug 1 Fix: Check permissions before returning
    if (!hasDistrictPermission(user, binDistrict)) {
      return [];
    }

    return [
      {
        resourceId: binId,
        district: binDistrict,
        details: `${roleLabel} bulk resolved ${typeof resolvedCount === 'number' ? resolvedCount : ''} alerts for bin [${binId}]${binDistrict ? ` in district [${binDistrict}]` : ''}`,
        extraMeta: { binId, batchOperation: 'bulk-resolve-bin' },
      },
    ];
  }

  return null;
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  private readonly logger = new Logger('AuditTrail');

  constructor(
    private readonly reflector: Reflector,
    @Optional()
    private readonly activityLogsService?: ActivityLogsService,
    @Optional()
    private readonly dataSource?: DataSource,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const auditOptions = this.reflector.get<AuditLogOptions>(
      AUDIT_LOG_METADATA_KEY,
      context.getHandler(),
    );

    if (!auditOptions || !this.activityLogsService) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<AuditRequest>();
    const user = request.user;

    const rawIp =
      (request.headers?.['x-forwarded-for'] as string)?.split(',')[0].trim() ||
      request.ip ||
      request.socket?.remoteAddress ||
      null;
    const ipAddress =
      typeof rawIp === 'string' ? rawIp.substring(0, 100) : null;
    const userAgent = request.headers?.['user-agent'] || null;

    const bodyRecord =
      request.body && typeof request.body === 'object'
        ? (request.body as Record<string, unknown>)
        : {};

    const rawResourceId = auditOptions.extractResourceId
      ? auditOptions.extractResourceId(request)
      : (request.params?.id as string | undefined) ||
        (bodyRecord.id as string | undefined) ||
        (bodyRecord.binId as string | undefined) ||
        (bodyRecord.gatewayId as string | undefined);
    const resourceIdFromReq = rawResourceId || null;

    const metadata: Record<string, unknown> = {
      method: request.method,
      url: request.originalUrl,
      params: request.params,
      query: request.query,
      body: sanitizeMetadata(request.body),
    };

    const roleLabel = user?.role || 'Admin';
    const requestStartTime = new Date();

    return next.handle().pipe(
      concatMap(async (responseData: unknown) => {
        await this.handleSuccessAudit({
          auditOptions,
          request,
          user,
          bodyRecord,
          metadata,
          ipAddress,
          userAgent,
          roleLabel,
          resourceIdFromReq,
          responseData,
          requestStartTime,
        });
        return responseData;
      }),
      catchError((error: unknown) =>
        from(
          (async () => {
            await this.handleErrorAudit({
              auditOptions,
              request,
              user,
              bodyRecord,
              metadata,
              ipAddress,
              userAgent,
              roleLabel,
              resourceIdFromReq,
              error,
              requestStartTime,
            });
            throw error;
          })(),
        ),
      ),
    );
  }

  private async handleSuccessAudit(params: {
    auditOptions: AuditLogOptions;
    request: AuditRequest;
    user?: AuthenticatedUser;
    bodyRecord: Record<string, unknown>;
    metadata: Record<string, unknown>;
    ipAddress: string | null;
    userAgent: string | null;
    roleLabel: string;
    resourceIdFromReq: string | null | undefined;
    responseData: unknown;
    requestStartTime?: Date;
  }): Promise<void> {
    try {
      const {
        auditOptions,
        request,
        user,
        bodyRecord,
        metadata,
        ipAddress,
        userAgent,
        roleLabel,
        resourceIdFromReq,
        responseData,
        requestStartTime,
      } = params;

      const resObj =
        responseData && typeof responseData === 'object'
          ? (responseData as Record<string, unknown>)
          : null;

      const rawResId = resObj?.id ?? resObj?.binId;
      const resId =
        typeof rawResId === 'string' || typeof rawResId === 'number'
          ? String(rawResId)
          : null;

      const finalResourceId = resourceIdFromReq || resId || null;

      const defaultDetails =
        auditOptions.details ||
        `${roleLabel} performed ${auditOptions.action} on ${auditOptions.resource}${finalResourceId ? ` [${finalResourceId}]` : ''}`;

      // Check for batch/bulk multi-target operations
      const multiTargets = await resolveMultiTargetItems(
        auditOptions.resource,
        auditOptions.action,
        bodyRecord,
        roleLabel,
        user,
        responseData,
        this.dataSource,
        requestStartTime,
      );

      if (multiTargets !== null) {
        // Bug 1 Fix: Check permissions before logging anything (only log targets within sub-admin's district)
        // Bug 2 Fix: Only log what actually got changed (multiTargets contains only mutated alerts)
        for (const target of multiTargets) {
          if (!hasDistrictPermission(user, target.district)) {
            continue;
          }
          await this.activityLogsService?.log({
            userId: user?.userId || user?.id || null,
            userName: user?.name || null,
            userEmail: user?.email || null,
            userRole: user?.role || null,
            action: auditOptions.action,
            resource: auditOptions.resource,
            resourceId: target.resourceId,
            district: target.district,
            details: target.details || defaultDetails,
            metadata: {
              ...metadata,
              ...(target.extraMeta || {}),
            },
            ipAddress,
            userAgent,
            status: ActivityStatus.SUCCESS,
          });
        }
        return;
      }

      const syncDistrict =
        auditOptions.extractDistrict?.(request) ||
        extractSyncDistrict(bodyRecord, responseData);

      const district =
        syncDistrict ??
        (await resolveSingleTargetDistrict(
          auditOptions.resource,
          finalResourceId,
          bodyRecord,
          responseData,
          this.dataSource,
        ));

      // Bug 1 Fix: Check permissions before logging anything
      if (!hasDistrictPermission(user, district)) {
        return;
      }

      await this.activityLogsService?.log({
        userId: user?.userId || user?.id || null,
        userName: user?.name || null,
        userEmail: user?.email || null,
        userRole: user?.role || null,
        action: auditOptions.action,
        resource: auditOptions.resource,
        resourceId: finalResourceId ? String(finalResourceId) : null,
        district,
        details: defaultDetails,
        metadata,
        ipAddress,
        userAgent,
        status: ActivityStatus.SUCCESS,
      });
    } catch (err: unknown) {
      this.logger.error(
        `Failed to record audit log: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async handleErrorAudit(params: {
    auditOptions: AuditLogOptions;
    request: AuditRequest;
    user?: AuthenticatedUser;
    bodyRecord: Record<string, unknown>;
    metadata: Record<string, unknown>;
    ipAddress: string | null;
    userAgent: string | null;
    roleLabel: string;
    resourceIdFromReq: string | null | undefined;
    error: unknown;
    requestStartTime?: Date;
  }): Promise<void> {
    try {
      const {
        auditOptions,
        request,
        user,
        bodyRecord,
        metadata,
        ipAddress,
        userAgent,
        roleLabel,
        resourceIdFromReq,
        error,
        requestStartTime,
      } = params;

      const errorMessage =
        error instanceof Error ? error.message : 'Operation failed';

      const defaultDetails =
        auditOptions.details ||
        `Failed ${auditOptions.action} on ${auditOptions.resource}${resourceIdFromReq ? ` [${resourceIdFromReq}]` : ''}`;

      const multiTargets = await resolveMultiTargetItems(
        auditOptions.resource,
        auditOptions.action,
        bodyRecord,
        roleLabel,
        user,
        null,
        this.dataSource,
        requestStartTime,
      );

      if (multiTargets !== null) {
        // Bug 1 Fix: Check permissions before logging anything
        for (const target of multiTargets) {
          if (!hasDistrictPermission(user, target.district)) {
            continue;
          }
          await this.activityLogsService?.log({
            userId: user?.userId || user?.id || null,
            userName: user?.name || null,
            userEmail: user?.email || null,
            userRole: user?.role || null,
            action: auditOptions.action,
            resource: auditOptions.resource,
            resourceId: target.resourceId,
            district: target.district,
            details:
              target.details ||
              `Failed ${auditOptions.action} on ${auditOptions.resource}`,
            metadata: {
              ...metadata,
              ...(target.extraMeta || {}),
            },
            ipAddress,
            userAgent,
            status: ActivityStatus.FAILED,
            errorMessage,
          });
        }
        return;
      }

      const syncDistrict =
        auditOptions.extractDistrict?.(request) ||
        extractSyncDistrict(bodyRecord, null);

      const district =
        syncDistrict ??
        (await resolveSingleTargetDistrict(
          auditOptions.resource,
          resourceIdFromReq,
          bodyRecord,
          null,
          this.dataSource,
        ));

      // Bug 1 Fix: Check permissions before logging anything
      if (!hasDistrictPermission(user, district)) {
        return;
      }

      await this.activityLogsService?.log({
        userId: user?.userId || user?.id || null,
        userName: user?.name || null,
        userEmail: user?.email || null,
        userRole: user?.role || null,
        action: auditOptions.action,
        resource: auditOptions.resource,
        resourceId: resourceIdFromReq ? String(resourceIdFromReq) : null,
        district,
        details: defaultDetails,
        metadata,
        ipAddress,
        userAgent,
        status: ActivityStatus.FAILED,
        errorMessage,
      });
    } catch (err: unknown) {
      this.logger.error(
        `Failed to record audit log on error: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
