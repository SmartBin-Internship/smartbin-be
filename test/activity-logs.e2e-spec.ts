import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { ActivityStatus } from '../src/modules/activity-logs/enums/activity-action.enum';

describe('ActivityLogs (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let dataSource: DataSource;

  let superAdminToken: string;
  let superAdminUserId: string;
  let subAdminToken: string;
  let ownerToken: string;
  let ownerUserId: string;

  let testBinId: string;
  let loggedActivityId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    jwtService = app.get(JwtService);
    dataSource = app.get(DataSource);

    // 1. Fetch or create real Super Admin
    const superAdmins = await dataSource.query(
      `SELECT id, email, role, district FROM users WHERE role = 'super_admin' AND is_active = true LIMIT 1`,
    );
    let superAdmin = superAdmins[0];
    if (!superAdmin) {
      const [created] = await dataSource.query(`
        INSERT INTO users (id, name, email, password_hash, role, is_active)
        VALUES (uuid_generate_v4(), 'E2E Admin', 'e2e.admin@smartbin.com', 'dummy_hash', 'super_admin', true)
        RETURNING id, email, role, district
      `);
      superAdmin = created;
    }
    superAdminUserId = superAdmin.id;

    // 2. Fetch or create real Sub-Admin
    const subAdmins = await dataSource.query(
      `SELECT id, email, role, district FROM users WHERE role = 'sub_admin' AND is_active = true LIMIT 1`,
    );
    let subAdmin = subAdmins[0];
    if (!subAdmin) {
      const [created] = await dataSource.query(`
        INSERT INTO users (id, name, email, password_hash, role, district, is_active)
        VALUES (uuid_generate_v4(), 'E2E SubAdmin', 'e2e.subadmin@smartbin.gov.kh', 'dummy_hash', 'sub_admin', 'Daun Penh', true)
        RETURNING id, email, role, district
      `);
      subAdmin = created;
    }

    // 3. Fetch or create real Owner
    const owners = await dataSource.query(
      `SELECT id, email, role, district FROM users WHERE role = 'owner' AND is_active = true LIMIT 1`,
    );
    let owner = owners[0];
    if (!owner) {
      const [created] = await dataSource.query(`
        INSERT INTO users (id, name, email, password_hash, role, district, is_active)
        VALUES (uuid_generate_v4(), 'E2E Owner', 'e2e.owner@smartbin.gov.kh', 'dummy_hash', 'owner', 'Daun Penh', true)
        RETURNING id, email, role, district
      `);
      owner = created;
    }
    ownerUserId = owner.id;

    // Create tokens for different roles
    superAdminToken = await jwtService.signAsync({
      sub: superAdmin.id,
      email: superAdmin.email,
      role: UserRole.SUPER_ADMIN,
      district: superAdmin.district || null,
    });

    subAdminToken = await jwtService.signAsync({
      sub: subAdmin.id,
      email: subAdmin.email,
      role: UserRole.SUB_ADMIN,
      district: subAdmin.district || 'Daun Penh',
    });

    ownerToken = await jwtService.signAsync({
      sub: owner.id,
      email: owner.email,
      role: UserRole.OWNER,
      district: owner.district || 'Daun Penh',
    });
  });

  afterAll(async () => {
    // Clean up created resources
    if (testBinId) {
      await dataSource.query(`DELETE FROM "smart_bins" WHERE "id" = $1`, [
        testBinId,
      ]);
    }
    if (loggedActivityId) {
      await dataSource.query(`DELETE FROM "activity_logs" WHERE "id" = $1`, [
        loggedActivityId,
      ]);
    }
    await app.close();
  });

  it('1. POST /bins - Admin action should execute successfully and trigger automatic audit log', async () => {
    const deviceEui = `e2e-audit-${Date.now()}`;

    const res = await request(app.getHttpServer())
      .post('/bins')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        name: 'Audit Trail Test Bin',
        locationName: 'Riverside Walk 12',
        deviceEui,
        district: 'Daun Penh',
        ownerId: ownerUserId,
        warningThreshold: 80,
        criticalThreshold: 90,
        binDepthCm: 100,
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    testBinId = res.body.id;

    // Small delay to ensure async audit logger completes
    await new Promise((r) => setTimeout(r, 200));
  });

  it('2. GET /activity-logs - Super Admin should view paginated audit logs', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs?limit=10')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body).toHaveProperty('meta');
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.meta.total).toBeGreaterThanOrEqual(1);

    // Verify the latest audit record was created for the bin registration
    const binLog = res.body.data.find(
      (item: any) =>
        item.resource === 'bins' &&
        item.action === 'CREATE' &&
        item.resourceId === testBinId,
    );

    expect(binLog).toBeDefined();
    expect(binLog.status).toBe(ActivityStatus.SUCCESS);
    expect(binLog.userRole).toBe(UserRole.SUPER_ADMIN);
    expect(binLog.details).toContain('Registered a new smart bin');

    loggedActivityId = binLog.id;
  });

  it('3. GET /activity-logs?search=... - Should search across audit records', async () => {
    const res = await request(app.getHttpServer())
      .get(`/activity-logs?search=${testBinId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data[0].resourceId).toBe(testBinId);
  });

  it('4. GET /activity-logs/stats - Should return audit monitoring metrics', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs/stats')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('totalLogs');
    expect(res.body).toHaveProperty('successfulLogs');
    expect(res.body).toHaveProperty('failedLogs');
    expect(res.body).toHaveProperty('logsToday');
    expect(res.body).toHaveProperty('byResource');
    expect(res.body).toHaveProperty('byAction');
    expect(res.body.totalLogs).toBeGreaterThanOrEqual(1);
  });

  it('5. GET /activity-logs/:id - Should retrieve detailed audit record with metadata', async () => {
    const res = await request(app.getHttpServer())
      .get(`/activity-logs/${loggedActivityId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(loggedActivityId);
    expect(res.body.action).toBe('CREATE');
    expect(res.body.resource).toBe('bins');
    expect(res.body.metadata).toBeDefined();
    expect(res.body.metadata.method).toBe('POST');
  });

  it('6. GET /activity-logs/export?format=csv - Should export audit logs as CSV', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs/export?format=csv&limit=5')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('.csv');
    expect(res.text).toContain('Log ID,Timestamp,User Name,User Email');
  });

  it('7. GET /activity-logs/export?format=json - Should export audit logs as JSON', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs/export?format=json&limit=5')
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/json');
    expect(Array.isArray(res.body)).toBe(true);
  });

  it('8. RBAC: GET /activity-logs - Non-admin user (Owner) must be rejected with 403', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(res.status).toBe(403);
  });

  it('8b. RBAC & Privacy: Sub-Admin and Super Admin responses must NOT serialize joined user profile', async () => {
    const res = await request(app.getHttpServer())
      .get('/activity-logs?limit=5')
      .set('Authorization', `Bearer ${subAdminToken}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('data');
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
    // Ensure joined user relation is completely absent (no profile leak: phone, avatar, etc.)
    expect(res.body.data[0].user).toBeUndefined();

    // Verify same privacy boundary on findOne
    const detailRes = await request(app.getHttpServer())
      .get(`/activity-logs/${loggedActivityId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.user).toBeUndefined();
  });

  it('9. Immutable Assurance: PUT and DELETE /activity-logs/:id must return 404 (no mutation endpoints exist)', async () => {
    const putRes = await request(app.getHttpServer())
      .put(`/activity-logs/${loggedActivityId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ action: 'TAMPERED' });

    expect(putRes.status).toBe(404);

    const deleteRes = await request(app.getHttpServer())
      .delete(`/activity-logs/${loggedActivityId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);

    expect(deleteRes.status).toBe(404);
  });

  it('10. Resource District Scoping: Mutation without district in body assigns affected bin district, not actor district', async () => {
    // Perform status update without passing district in body
    const statusRes = await request(app.getHttpServer())
      .patch(`/bins/${testBinId}/status`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ status: 'maintenance' });

    expect(statusRes.status).toBe(200);

    // Wait 100ms for async logger
    await new Promise((r) => setTimeout(r, 150));

    // Sub-Admin in Daun Penh (matching testBinId's district) must see this log
    const subAdminRes = await request(app.getHttpServer())
      .get(`/activity-logs?resource=bins&action=STATUS_CHANGE&limit=5`)
      .set('Authorization', `Bearer ${subAdminToken}`);

    expect(subAdminRes.status).toBe(200);
    const matchingLog = subAdminRes.body.data.find(
      (l: any) => l.resourceId === testBinId && l.action === 'STATUS_CHANGE',
    );
    expect(matchingLog).toBeDefined();
    expect(matchingLog.district).toBe('Daun Penh');
  });

  it('11. Mixed batch acknowledge: batch with 1 unacknowledged alert and 1 already acknowledged alert only audits the affected alert', async () => {
    // Create 1 unacknowledged alert and 1 already acknowledged alert
    const [alertUnack] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, is_resolved, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Unacknowledged alert for E2E', false, false, NOW())
      RETURNING id
    `,
      [testBinId],
    );

    const [alertAlreadyAck] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, acknowledged_at, is_resolved, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Already acknowledged alert for E2E', true, NOW() - INTERVAL '1 hour', false, NOW())
      RETURNING id
    `,
      [testBinId],
    );

    try {
      // Submit batch containing both
      const ackRes = await request(app.getHttpServer())
        .post('/alerts/batch-ack')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ ids: [alertUnack.id, alertAlreadyAck.id] });

      expect(ackRes.status).toBe(201);
      expect(ackRes.body.count).toBe(1);

      await new Promise((r) => setTimeout(r, 150));

      // Query activity logs for both alerts
      const logRes1 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertUnack.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes1.status).toBe(200);
      const unackAudit = logRes1.body.data.find(
        (l: any) => l.resourceId === alertUnack.id && l.action === 'BATCH_ACK',
      );
      expect(unackAudit).toBeDefined();
      expect(unackAudit.status).toBe(ActivityStatus.SUCCESS);

      const logRes2 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertAlreadyAck.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes2.status).toBe(200);
      const alreadyAckAudit = logRes2.body.data.find(
        (l: any) =>
          l.resourceId === alertAlreadyAck.id && l.action === 'BATCH_ACK',
      );
      // The already acknowledged alert must NOT receive an audit log from this batch
      expect(alreadyAckAudit).toBeUndefined();
    } finally {
      await dataSource.query(`DELETE FROM alerts WHERE id IN ($1, $2)`, [
        alertUnack.id,
        alertAlreadyAck.id,
      ]);
    }
  });

  it('12. Owner mixed batch acknowledge: owner submitting eligible alert alongside foreign alert only audits eligible alert', async () => {
    // Create foreign bin owned by super admin
    const [foreignBin] = await dataSource.query(
      `
      INSERT INTO smart_bins (id, owner_id, name, location_name, device_eui, district)
      VALUES (uuid_generate_v4(), $1, 'Foreign E2E Bin', 'Foreign Location', $2, 'Daun Penh')
      RETURNING id
    `,
      [superAdminUserId, `foreign-eui-${Date.now()}`],
    );

    // Create eligible alert on owner's bin and already-acknowledged alert on foreign bin
    const [alertOwner] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, is_resolved, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Owner eligible alert', false, false, NOW())
      RETURNING id
    `,
      [testBinId],
    );

    const [alertForeign] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, acknowledged_at, is_resolved, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Foreign alert already acked', true, NOW() - INTERVAL '1 hour', false, NOW())
      RETURNING id
    `,
      [foreignBin.id],
    );

    try {
      const ackRes = await request(app.getHttpServer())
        .post('/alerts/batch-ack')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ ids: [alertOwner.id, alertForeign.id] });

      expect(ackRes.status).toBe(201);
      expect(ackRes.body.count).toBe(1);

      await new Promise((r) => setTimeout(r, 150));

      const logRes1 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertOwner.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes1.status).toBe(200);
      const ownerAudit = logRes1.body.data.find(
        (l: any) => l.resourceId === alertOwner.id && l.action === 'BATCH_ACK',
      );
      expect(ownerAudit).toBeDefined();
      expect(ownerAudit.userId).toBe(ownerUserId);

      const logRes2 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertForeign.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes2.status).toBe(200);
      const foreignAudit = logRes2.body.data.find(
        (l: any) =>
          l.resourceId === alertForeign.id && l.action === 'BATCH_ACK',
      );
      // The foreign alert must NOT be audited for this owner
      expect(foreignAudit).toBeUndefined();
    } finally {
      await dataSource.query(`DELETE FROM alerts WHERE id IN ($1, $2)`, [
        alertOwner.id,
        alertForeign.id,
      ]);
      await dataSource.query(`DELETE FROM smart_bins WHERE id = $1`, [
        foreignBin.id,
      ]);
    }
  });

  it('13. Mixed batch bulk-resolve: batch with 1 unresolved alert and 1 already resolved alert only audits the affected alert', async () => {
    const [alertUnresolved] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, is_resolved, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Unresolved alert for E2E', false, false, NOW())
      RETURNING id
    `,
      [testBinId],
    );

    const [alertAlreadyResolved] = await dataSource.query(
      `
      INSERT INTO alerts (id, bin_id, type, severity, message, is_acknowledged, is_resolved, resolved_at, triggered_at)
      VALUES (uuid_generate_v4(), $1, 'bin_full', 'high', 'Already resolved alert for E2E', true, true, NOW() - INTERVAL '1 hour', NOW())
      RETURNING id
    `,
      [testBinId],
    );

    try {
      const resolveRes = await request(app.getHttpServer())
        .patch('/alerts/bulk-resolve')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ alertIds: [alertUnresolved.id, alertAlreadyResolved.id] });

      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.resolvedCount).toBe(1);

      await new Promise((r) => setTimeout(r, 150));

      const logRes1 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertUnresolved.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes1.status).toBe(200);
      const unresAudit = logRes1.body.data.find(
        (l: any) =>
          l.resourceId === alertUnresolved.id && l.action === 'BULK_RESOLVE',
      );
      expect(unresAudit).toBeDefined();
      expect(unresAudit.status).toBe(ActivityStatus.SUCCESS);

      const logRes2 = await request(app.getHttpServer())
        .get(`/activity-logs?search=${alertAlreadyResolved.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(logRes2.status).toBe(200);
      const alreadyResAudit = logRes2.body.data.find(
        (l: any) =>
          l.resourceId === alertAlreadyResolved.id &&
          l.action === 'BULK_RESOLVE',
      );
      expect(alreadyResAudit).toBeUndefined();
    } finally {
      await dataSource.query(`DELETE FROM alerts WHERE id IN ($1, $2)`, [
        alertUnresolved.id,
        alertAlreadyResolved.id,
      ]);
    }
  });
});
