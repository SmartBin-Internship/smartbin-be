import { ExecutionContext, CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of, throwError } from 'rxjs';
import { AuditLogInterceptor } from './audit-log.interceptor';
import { ActivityLogsService } from '../activity-logs.service';
import {
  ActivityAction,
  ActivityResource,
  ActivityStatus,
} from '../enums/activity-action.enum';
import { UserRole } from '../../users/entities/user.entity';
import { AlertType } from '../../../common/enums/alert-type.enum';

describe('AuditLogInterceptor', () => {
  let interceptor: AuditLogInterceptor;
  let reflector: Reflector;
  let activityLogsService: ActivityLogsService;

  const mockLogsService = {
    log: jest.fn().mockResolvedValue({}),
  };

  const mockReflector = {
    get: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    reflector = mockReflector as any;
    activityLogsService = mockLogsService as any;
    interceptor = new AuditLogInterceptor(reflector, activityLogsService);
  });

  it('should pass through when no audit metadata is set', (done) => {
    mockReflector.get.mockReturnValue(undefined);

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
    };

    const handler: CallHandler = {
      handle: () => of('result'),
    };

    interceptor.intercept(context as ExecutionContext, handler).subscribe({
      next: (val) => {
        expect(val).toBe('result');
        expect(mockLogsService.log).not.toHaveBeenCalled();
        done();
      },
    });
  });

  it('should record an audit log on successful execution', (done) => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.CREATE,
      details: 'Registered bin',
    });

    const mockRequest = {
      user: {
        userId: 'admin-id',
        name: 'Admin',
        email: 'admin@test.com',
        role: 'super_admin',
        district: 'Daun Penh',
      },
      headers: {
        'user-agent': 'Jest-Agent',
        'x-forwarded-for': '127.0.0.1',
      },
      method: 'POST',
      originalUrl: '/bins',
      params: {},
      query: {},
      body: { name: 'Bin-1' },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () => of({ id: 'new-bin-id' }),
    };

    interceptor.intercept(context as ExecutionContext, handler).subscribe({
      next: (val) => {
        expect(val).toEqual({ id: 'new-bin-id' });
        expect(mockLogsService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            userId: 'admin-id',
            action: ActivityAction.CREATE,
            resource: ActivityResource.BINS,
            resourceId: 'new-bin-id',
            status: ActivityStatus.SUCCESS,
          }),
        );
        done();
      },
    });
  });

  it('should record an audit log with status FAILED when error occurs', (done) => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.DELETE,
    });

    const mockRequest = {
      user: { userId: 'admin-id' },
      headers: {},
      method: 'DELETE',
      originalUrl: '/bins/bin-1',
      params: { id: 'bin-1' },
      query: {},
      body: {},
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () => throwError(() => new Error('Bin not found')),
    };

    interceptor.intercept(context as ExecutionContext, handler).subscribe({
      error: (err) => {
        expect(err.message).toBe('Bin not found');
        expect(mockLogsService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            resource: ActivityResource.BINS,
            action: ActivityAction.DELETE,
            resourceId: 'bin-1',
            status: ActivityStatus.FAILED,
            errorMessage: 'Bin not found',
          }),
        );
        done();
      },
    });
  });

  it('should assign affected resource district, NOT the actor user.district', (done) => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.RESOLVE,
      details: 'Resolved alert',
    });

    // Technician is assigned to Daun Penh, but operates on Chamkar Mon alert
    const mockRequest = {
      user: {
        userId: 'tech-1',
        name: 'Technician',
        role: 'technician',
        district: 'Daun Penh', // Actor district
      },
      headers: {},
      method: 'PATCH',
      originalUrl: '/alerts/alert-99/resolve',
      params: { id: 'alert-99' },
      query: {},
      body: { resolutionNotes: 'Fixed sensor' }, // No district in body
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    // Response returns the alert with joined bin in Chamkar Mon
    const handler: CallHandler = {
      handle: () =>
        of({
          id: 'alert-99',
          binId: 'bin-77',
          bin: { id: 'bin-77', district: 'Chamkar Mon' },
        }),
    };

    interceptor.intercept(context as ExecutionContext, handler).subscribe({
      next: () => {
        expect(mockLogsService.log).toHaveBeenCalledWith(
          expect.objectContaining({
            resource: ActivityResource.ALERTS,
            action: ActivityAction.RESOLVE,
            resourceId: 'alert-99',
            district: 'Chamkar Mon', // MUST be resource district, NOT Daun Penh
          }),
        );
        done();
      },
    });
  });

  it('should emit per-target records for batch-ack across multiple districts', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValueOnce([
        { id: 'alert-1', district: 'Daun Penh', bin_id: 'bin-1' },
        { id: 'alert-2', district: 'Chamkar Mon', bin_id: 'bin-2' },
      ]),
    };

    const multiInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'admin-1',
        role: 'super_admin',
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-1', 'alert-2'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () => of({ count: 2, message: 'Acknowledged 2 alerts' }),
    };

    await new Promise<void>((resolve) => {
      multiInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            // Because interceptor awaits audit log persistence, logs are already written
            expect(mockDataSource.query).toHaveBeenCalled();
            expect(mockLogsService.log).toHaveBeenCalledTimes(2);

            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resource: ActivityResource.ALERTS,
                action: ActivityAction.BATCH_ACK,
                resourceId: 'alert-1',
                district: 'Daun Penh',
              }),
            );

            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resource: ActivityResource.ALERTS,
                action: ActivityAction.BATCH_ACK,
                resourceId: 'alert-2',
                district: 'Chamkar Mon',
              }),
            );
            resolve();
          },
        });
    });
  });

  it('should await audit log persistence before emitting the business operation response', (done) => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
      details: 'Updated bin',
    });

    let logPersisted = false;
    mockLogsService.log.mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20));
      logPersisted = true;
      return {};
    });

    const mockRequest = {
      user: { userId: 'admin-1', role: 'super_admin' },
      headers: {},
      method: 'PATCH',
      originalUrl: '/bins/bin-1',
      params: { id: 'bin-1' },
      query: {},
      body: {},
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () => of({ id: 'bin-1', name: 'Updated Name' }),
    };

    interceptor.intercept(context as ExecutionContext, handler).subscribe({
      next: (val) => {
        expect(val).toEqual({ id: 'bin-1', name: 'Updated Name' });
        // Response is emitted ONLY AFTER the audit log has been persisted
        expect(logPersisted).toBe(true);
        done();
      },
    });
  });

  it('Bug 1: Sub-Admin should not see or log foreign district data in multi-target batch-ack', async () => {
    const mockDataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 'alert-1', district: 'Daun Penh', bin_id: 'bin-1' },
        ]),
    };

    const subAdminInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'sub-admin-1',
        role: 'sub_admin',
        district: 'Daun Penh',
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-1', 'alert-foreign'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () => of({ count: 1, message: 'Acknowledged 1 alert' }),
    };

    await new Promise<void>((resolve) => {
      subAdminInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            // Should query with district restriction
            expect(mockDataSource.query).toHaveBeenCalled();
            // Should only log alert-1 in Daun Penh, never foreign district
            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-1',
                district: 'Daun Penh',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  it('Bug 2: Batch operation with count 0 should NOT emit any success audit logs', async () => {
    const mockDataSource = {
      query: jest.fn(),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'admin-1',
        role: 'super_admin',
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-already-ack', 'alert-invalid'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ count: 0, message: 'Successfully acknowledged 0 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            // No alerts changed -> 0 success logs emitted
            expect(mockLogsService.log).not.toHaveBeenCalled();
            resolve();
          },
        });
    });
  });

  it('Bug 2: Only actually changed alerts are logged in batch operations', async () => {
    // 3 alerts requested, but only 1 was actually changed (the other 2 were already acknowledged/ignored)
    const mockDataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([
          { id: 'alert-2', district: 'Daun Penh', bin_id: 'bin-2' },
        ]),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'admin-1',
        role: 'super_admin',
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-1', 'alert-2', 'alert-3'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ count: 1, message: 'Successfully acknowledged 1 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            // Only alert-2 (the one that actually changed) is logged
            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-2',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  it('Mixed batch acknowledgment: should query with actor, timestamp, and limit restrictions and only log changed alert', async () => {
    let capturedSql = '';
    let capturedParams: any[] = [];
    const mockDataSource = {
      query: jest.fn().mockImplementation((sql: string, params: any[]) => {
        capturedSql = sql;
        capturedParams = params;
        // Simulates DB returning only the top-1 newest alert matching the criteria
        return Promise.resolve([
          {
            id: 'alert-1',
            district: 'Daun Penh',
            bin_id: 'bin-1',
            owner_id: 'admin-1',
            type: AlertType.BIN_FULL,
          },
        ]);
      }),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'admin-1',
        role: UserRole.SUPER_ADMIN,
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-1', 'alert-already-ack'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ count: 1, message: 'Successfully acknowledged 1 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            expect(mockDataSource.query).toHaveBeenCalled();
            expect(capturedSql).toContain('a.acknowledged_by =');
            expect(capturedSql).toContain('a.acknowledged_at >=');
            expect(capturedSql).toContain(
              'ORDER BY a.acknowledged_at DESC NULLS LAST',
            );
            expect(capturedSql).toContain('LIMIT');
            // Limit is 1
            expect(capturedParams[capturedParams.length - 1]).toBe(1);

            // Only 1 log emitted for alert-1
            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-1',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  it('Mixed batch resolution: should query with actor, timestamp, and limit restrictions and only log changed alert', async () => {
    let capturedSql = '';
    let capturedParams: any[] = [];
    const mockDataSource = {
      query: jest.fn().mockImplementation((sql: string, params: any[]) => {
        capturedSql = sql;
        capturedParams = params;
        return Promise.resolve([
          {
            id: 'alert-resolve-1',
            district: 'Daun Penh',
            bin_id: 'bin-1',
            owner_id: 'admin-1',
            type: AlertType.BIN_FULL,
          },
        ]);
      }),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
      details: 'Bulk resolved alerts',
    });

    const mockRequest = {
      user: {
        userId: 'admin-1',
        role: UserRole.SUPER_ADMIN,
      },
      headers: {},
      method: 'PATCH',
      originalUrl: '/alerts/bulk-resolve',
      params: {},
      query: {},
      body: { alertIds: ['alert-resolve-1', 'alert-already-resolved'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ resolvedCount: 1, message: 'Successfully resolved 1 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            expect(mockDataSource.query).toHaveBeenCalled();
            expect(capturedSql).toContain('a.resolved_by =');
            expect(capturedSql).toContain('a.resolved_at >=');
            expect(capturedSql).toContain(
              'ORDER BY a.resolved_at DESC NULLS LAST',
            );
            expect(capturedSql).toContain('LIMIT');
            expect(capturedParams[capturedParams.length - 1]).toBe(1);

            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-resolve-1',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  it('Owner role: should enforce owner restrictions (b.owner_id and not maintenance_requested) in bulk queries', async () => {
    let capturedSql = '';
    const mockDataSource = {
      query: jest.fn().mockImplementation((sql: string) => {
        capturedSql = sql;
        return Promise.resolve([
          {
            id: 'alert-own',
            district: 'Daun Penh',
            bin_id: 'bin-1',
            owner_id: 'owner-1',
            type: AlertType.BIN_FULL,
          },
        ]);
      }),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'owner-1',
        role: UserRole.OWNER,
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-own', 'alert-foreign-already-ack'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ count: 1, message: 'Successfully acknowledged 1 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            expect(capturedSql).toContain('b.owner_id =');
            expect(capturedSql).toContain("a.type != 'maintenance_requested'");

            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-own',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  it('Owner role: should reject foreign alerts in TypeScript filter even if DB returned them', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValueOnce([
        {
          id: 'alert-own',
          district: 'Daun Penh',
          bin_id: 'bin-1',
          owner_id: 'owner-1',
          type: AlertType.BIN_FULL,
        },
        {
          id: 'alert-foreign',
          district: 'Daun Penh',
          bin_id: 'bin-2',
          owner_id: 'foreign-owner',
          type: AlertType.BIN_FULL,
        },
      ]),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
      details: 'Batch acknowledged alerts',
    });

    const mockRequest = {
      user: {
        userId: 'owner-1',
        role: UserRole.OWNER,
      },
      headers: {},
      method: 'POST',
      originalUrl: '/alerts/batch-ack',
      params: {},
      query: {},
      body: { ids: ['alert-own', 'alert-foreign'] },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ count: 1, message: 'Successfully acknowledged 1 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            // alert-foreign filtered out by owner_id check
            expect(mockLogsService.log).toHaveBeenCalledTimes(1);
            expect(mockLogsService.log).toHaveBeenCalledWith(
              expect.objectContaining({
                resourceId: 'alert-own',
                status: ActivityStatus.SUCCESS,
              }),
            );
            resolve();
          },
        });
    });
  });

  // ---------------------------------------------------------------------------
  // Additional coverage: single-target DB district resolution, permission gates,
  // error-path multi-target logging, no-dataSource fallbacks and catch blocks.
  // ---------------------------------------------------------------------------

  const makeContext = (mockRequest: any): ExecutionContext =>
    ({
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    }) as any;

  const run = (
    intc: AuditLogInterceptor,
    ctx: ExecutionContext,
    handler: CallHandler,
  ) =>
    new Promise<{ value?: unknown; error?: unknown }>((resolve) => {
      intc.intercept(ctx, handler).subscribe({
        next: (value) => resolve({ value }),
        error: (error) => resolve({ error }),
      });
    });

  const baseRequest = (overrides: Record<string, unknown> = {}) => ({
    user: { userId: 'admin-1', role: UserRole.SUPER_ADMIN },
    headers: {},
    method: 'PATCH',
    originalUrl: '/x',
    params: {},
    query: {},
    body: {},
    ...overrides,
  });

  it('resolves district via DB lookup for BINS when response/body carry none', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Daun Penh' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
      details: 'Updated bin',
    });

    const ctx = makeContext(baseRequest({ params: { id: 'bin-1' } }));
    await run(intc, ctx, { handle: () => of({}) });

    expect(mockDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM smart_bins'),
      ['bin-1'],
    );
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'bin-1', district: 'Daun Penh' }),
    );
  });

  it('resolves district via DB lookup for GATEWAYS', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Sen Sok' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.GATEWAYS,
      action: ActivityAction.UPDATE,
    });

    await run(intc, makeContext(baseRequest({ params: { id: 'gw-1' } })), {
      handle: () => of({}),
    });

    expect(mockDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM gateways'),
      ['gw-1'],
    );
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'gw-1', district: 'Sen Sok' }),
    );
  });

  it('resolves district via DB join for ALERTS single-target', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Chamkar Mon' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.RESOLVE,
    });

    await run(intc, makeContext(baseRequest({ params: { id: 'alert-1' } })), {
      handle: () => of({ id: 'alert-1' }),
    });

    expect(mockDataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM alerts a LEFT JOIN smart_bins'),
      ['alert-1'],
    );
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ district: 'Chamkar Mon' }),
    );
  });

  it('swallows DB errors during single-target district lookup and logs with null district', async () => {
    const mockDataSource = {
      query: jest.fn().mockRejectedValue(new Error('connection reset')),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
    });

    await run(intc, makeContext(baseRequest({ params: { id: 'bin-1' } })), {
      handle: () => of({}),
    });

    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'bin-1', district: null }),
    );
  });

  it('does not log when a sub-admin acts on a resource outside their district', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Chamkar Mon' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
    });

    const req = baseRequest({
      user: {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      },
      params: { id: 'bin-1' },
    });
    await run(intc, makeContext(req), { handle: () => of({}) });

    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('redacts sensitive body fields and derives district from the request body', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.CREATE,
    });

    const req = baseRequest({
      method: 'POST',
      body: {
        name: 'Bin-1',
        district: 'Daun Penh',
        password: 'super-secret',
        nested: { apiKey: 'abc123' },
      },
    });
    await run(interceptor, makeContext(req), { handle: () => of({}) });

    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        district: 'Daun Penh',
        metadata: expect.objectContaining({
          body: expect.objectContaining({
            password: '***REDACTED***',
            nested: { apiKey: '***REDACTED***' },
          }),
        }),
      }),
    );
  });

  it('derives district from response.gateway.district', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.GATEWAYS,
      action: ActivityAction.UPDATE,
    });

    await run(interceptor, makeContext(baseRequest()), {
      handle: () => of({ gateway: { district: 'Sen Sok' } }),
    });

    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ district: 'Sen Sok' }),
    );
  });

  it('uses auditOptions.extractDistrict / extractResourceId when provided', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
      extractResourceId: () => 'custom-id',
      extractDistrict: () => 'Custom District',
    });

    await run(interceptor, makeContext(baseRequest()), {
      handle: () => of({}),
    });

    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'custom-id',
        district: 'Custom District',
      }),
    );
  });

  it('batch-ack falls back to slicing ids by count when no dataSource is injected', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
    });

    const req = baseRequest({
      method: 'POST',
      body: { ids: ['a1', 'a2', 'a3'] },
    });
    await run(interceptor, makeContext(req), {
      handle: () => of({ count: 2 }),
    });

    expect(mockLogsService.log).toHaveBeenCalledTimes(2);
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'a1' }),
    );
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'a2' }),
    );
  });

  it('batch-ack with count 0 and no dataSource emits nothing', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
    });

    await run(
      interceptor,
      makeContext(baseRequest({ method: 'POST', body: { ids: ['a1'] } })),
      { handle: () => of({ count: 0 }) },
    );

    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('bulk-resolve (alertIds) falls back to slicing by resolvedCount without dataSource', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    await run(
      interceptor,
      makeContext(baseRequest({ body: { alertIds: ['r1', 'r2', 'r3'] } })),
      { handle: () => of({ resolvedCount: 2 }) },
    );

    expect(mockLogsService.log).toHaveBeenCalledTimes(2);
  });

  it('bulk-resolve (alertIds) with resolvedCount 0 emits nothing', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    await run(
      interceptor,
      makeContext(baseRequest({ body: { alertIds: ['r1'] } })),
      { handle: () => of({ resolvedCount: 0 }) },
    );

    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('bulk-resolve (alertIds) applies sub-admin district variant restriction in SQL', async () => {
    let capturedSql = '';
    const mockDataSource = {
      query: jest.fn().mockImplementation((sql: string) => {
        capturedSql = sql;
        return Promise.resolve([
          { id: 'r1', district: 'Daun Penh', bin_id: 'b1' },
        ]);
      }),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    const req = baseRequest({
      user: {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      },
      body: { alertIds: ['r1', 'r2'] },
    });
    await run(intc, makeContext(req), {
      handle: () => of({ resolvedCount: 1 }),
    });

    expect(capturedSql).toContain('LOWER(TRIM(b.district))');
    expect(mockLogsService.log).toHaveBeenCalledTimes(1);
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'r1', district: 'Daun Penh' }),
    );
  });

  it('bulk-resolve (alertIds) DB path filters out foreign-owner and maintenance rows for OWNER', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([
        {
          id: 'r1',
          district: 'Daun Penh',
          bin_id: 'b1',
          owner_id: 'owner-1',
          type: AlertType.BIN_FULL,
        },
        {
          id: 'r2',
          district: 'Daun Penh',
          bin_id: 'b2',
          owner_id: 'someone-else',
          type: AlertType.BIN_FULL,
        },
        {
          id: 'r3',
          district: 'Daun Penh',
          bin_id: 'b3',
          owner_id: 'owner-1',
          type: AlertType.MAINTENANCE_REQUESTED,
        },
      ]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    const req = baseRequest({
      user: { userId: 'owner-1', role: UserRole.OWNER },
      body: { alertIds: ['r1', 'r2', 'r3'] },
    });
    await run(intc, makeContext(req), {
      handle: () => of({ resolvedCount: 3 }),
    });

    expect(mockLogsService.log).toHaveBeenCalledTimes(1);
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({ resourceId: 'r1' }),
    );
  });

  it('Case C: bulk resolve by binId with resolvedCount 0 emits nothing', async () => {
    const mockDataSource = { query: jest.fn() };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    await run(intc, makeContext(baseRequest({ body: { binId: 'bin-1' } })), {
      handle: () => of({ resolvedCount: 0 }),
    });

    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('Case C: bulk resolve by binId rejects a foreign district for a sub-admin', async () => {
    const mockDataSource = {
      query: jest
        .fn()
        .mockResolvedValue([{ district: 'Chamkar Mon', owner_id: null }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    const req = baseRequest({
      user: {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      },
      body: { binId: 'bin-1' },
    });
    await run(intc, makeContext(req), {
      handle: () => of({ resolvedCount: 3 }),
    });

    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('Case C: bulk resolve by binId logs a single record for a super-admin', async () => {
    const mockDataSource = {
      query: jest
        .fn()
        .mockResolvedValue([{ district: 'Daun Penh', owner_id: 'owner-9' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
    });

    await run(intc, makeContext(baseRequest({ body: { binId: 'bin-1' } })), {
      handle: () => of({ resolvedCount: 3 }),
    });

    expect(mockLogsService.log).toHaveBeenCalledTimes(1);
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'bin-1',
        district: 'Daun Penh',
        status: ActivityStatus.SUCCESS,
      }),
    );
  });

  it('error path: emits per-target FAILED logs for a batch operation', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([
        { id: 'a1', district: 'Daun Penh', bin_id: 'b1' },
        { id: 'a2', district: 'Chamkar Mon', bin_id: 'b2' },
      ]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BATCH_ACK,
    });

    const req = baseRequest({
      method: 'POST',
      body: { ids: ['a1', 'a2'] },
    });
    const result = await run(intc, makeContext(req), {
      handle: () => throwError(() => new Error('batch failed')),
    });

    expect((result.error as Error).message).toBe('batch failed');
    expect(mockLogsService.log).toHaveBeenCalledTimes(2);
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'a1',
        status: ActivityStatus.FAILED,
        errorMessage: 'batch failed',
      }),
    );
  });

  it('error path: skips FAILED single-target log when sub-admin is out of district', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Chamkar Mon' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.DELETE,
    });

    const req = baseRequest({
      method: 'DELETE',
      user: {
        userId: 'sub-1',
        role: UserRole.SUB_ADMIN,
        district: 'Daun Penh',
      },
      params: { id: 'bin-1' },
    });
    const result = await run(intc, makeContext(req), {
      handle: () => throwError(() => new Error('nope')),
    });

    expect((result.error as Error).message).toBe('nope');
    expect(mockLogsService.log).not.toHaveBeenCalled();
  });

  it('error path: logs FAILED with DB-resolved district for a super-admin', async () => {
    const mockDataSource = {
      query: jest.fn().mockResolvedValue([{ district: 'Daun Penh' }]),
    };
    const intc = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.DELETE,
    });

    const req = baseRequest({ method: 'DELETE', params: { id: 'bin-1' } });
    const result = await run(intc, makeContext(req), {
      handle: () => throwError(() => new Error('boom')),
    });

    expect((result.error as Error).message).toBe('boom');
    expect(mockLogsService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceId: 'bin-1',
        district: 'Daun Penh',
        status: ActivityStatus.FAILED,
      }),
    );
  });

  it('success path: a throwing activityLogsService is caught and the response still emits', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.UPDATE,
    });
    mockLogsService.log.mockRejectedValueOnce(new Error('logs table down'));

    const result = await run(
      interceptor,
      makeContext(baseRequest({ params: { id: 'bin-1' } })),
      { handle: () => of({ id: 'bin-1', ok: true }) },
    );

    expect(result.error).toBeUndefined();
    expect(result.value).toEqual({ id: 'bin-1', ok: true });
  });

  it('error path: a throwing activityLogsService is caught and the original error propagates', async () => {
    mockReflector.get.mockReturnValue({
      resource: ActivityResource.BINS,
      action: ActivityAction.DELETE,
    });
    mockLogsService.log.mockRejectedValueOnce(new Error('logs table down'));

    const result = await run(
      interceptor,
      makeContext(baseRequest({ method: 'DELETE', params: { id: 'bin-1' } })),
      { handle: () => throwError(() => new Error('original failure')) },
    );

    expect((result.error as Error).message).toBe('original failure');
  });

  it('Case C: Bulk resolve by binId should reject foreign bin for Owner role', async () => {
    const mockDataSource = {
      query: jest
        .fn()
        .mockResolvedValueOnce([
          { district: 'Daun Penh', owner_id: 'foreign-owner-id' },
        ]),
    };

    const batchInterceptor = new AuditLogInterceptor(
      reflector,
      activityLogsService,
      mockDataSource as any,
    );

    mockReflector.get.mockReturnValue({
      resource: ActivityResource.ALERTS,
      action: ActivityAction.BULK_RESOLVE,
      details: 'Bulk resolved alerts',
    });

    const mockRequest = {
      user: {
        userId: 'owner-1',
        role: UserRole.OWNER,
      },
      headers: {},
      method: 'PATCH',
      originalUrl: '/alerts/bulk-resolve',
      params: {},
      query: {},
      body: { binId: 'foreign-bin-1' },
    };

    const context: Partial<ExecutionContext> = {
      getHandler: jest.fn(),
      switchToHttp: () =>
        ({
          getRequest: () => mockRequest,
        }) as any,
    };

    const handler: CallHandler = {
      handle: () =>
        of({ resolvedCount: 3, message: 'Successfully resolved 3 alert(s).' }),
    };

    await new Promise<void>((resolve) => {
      batchInterceptor
        .intercept(context as ExecutionContext, handler)
        .subscribe({
          next: () => {
            expect(mockLogsService.log).not.toHaveBeenCalled();
            resolve();
          },
        });
    });
  });
});
