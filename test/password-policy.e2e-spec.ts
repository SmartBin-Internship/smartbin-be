import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { ValidationPipe } from '../src/common/pipes/validation.pipe';
import { UserRole } from '../src/modules/users/entities/user.entity';
import { SettingCategory } from '../src/modules/system-settings/enums/setting-category.enum';
import { DEFAULT_SYSTEM_SETTINGS } from '../src/modules/system-settings/system-settings.service';

describe('Dynamic Password Policy (e2e)', () => {
  let app: INestApplication<App>;
  let jwtService: JwtService;
  let dataSource: DataSource;

  let superAdminToken: string;
  let ownerToken: string;
  let testOwnerId: string;
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    // Global validation pipe must be active to reproduce and verify the issue
    app.useGlobalPipes(new ValidationPipe());
    await app.init();

    jwtService = app.get(JwtService);
    dataSource = app.get(DataSource);

    // 1. Fetch or create Super Admin
    const superAdmins = await dataSource.query(
      `SELECT id, email, role, district FROM users WHERE role = 'super_admin' AND is_active = true LIMIT 1`,
    );
    let superAdmin = superAdmins[0];
    if (!superAdmin) {
      const [created] = await dataSource.query(`
        INSERT INTO users (id, name, email, password_hash, role, is_active)
        VALUES (uuid_generate_v4(), 'E2E Pwd Admin', 'e2e.pwdadmin@pwdpolicy-test.com', 'dummy_hash', 'super_admin', true)
        RETURNING id, email, role, district
      `);
      superAdmin = created;
      createdUserIds.push(superAdmin.id);
    }

    superAdminToken = await jwtService.signAsync({
      sub: superAdmin.id,
      email: superAdmin.email,
      role: UserRole.SUPER_ADMIN,
      district: superAdmin.district || null,
    });

    // 2. Fetch or create Owner
    const [createdOwner] = await dataSource.query(`
      INSERT INTO users (id, name, email, password_hash, role, district, is_active)
      VALUES (uuid_generate_v4(), 'E2E Pwd Owner', 'e2e.owner@pwdpolicy-test.com', '$2b$10$Wp83nU10WlZ1m5WjWw13e.k16yUjT8iHk7qZzH6Z3JbB1c9h9G8kG', 'owner', 'Daun Penh', true)
      RETURNING id, email, role, district
    `);
    testOwnerId = createdOwner.id;
    createdUserIds.push(testOwnerId);

    ownerToken = await jwtService.signAsync({
      sub: createdOwner.id,
      email: createdOwner.email,
      role: UserRole.OWNER,
      district: createdOwner.district || 'Daun Penh',
    });
  });

  afterAll(async () => {
    try {
      // Restore default authentication policy
      await request(app.getHttpServer())
        .patch('/settings/authentication')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(DEFAULT_SYSTEM_SETTINGS[SettingCategory.AUTHENTICATION]);

      // Cleanup any test users created
      await dataSource.query(
        `DELETE FROM users WHERE email LIKE '%@pwdpolicy-test.com'`,
      );
    } catch {
      // Ignore cleanup error if already disconnected
    }

    if (app) {
      await app.close();
    }
  });

  describe('Relaxed Password Policy', () => {
    beforeAll(async () => {
      // Configure relaxed policy: minLength: 6, no uppercase, no numbers, no special chars
      const res = await request(app.getHttpServer())
        .patch('/settings/authentication')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          passwordMinLength: 6,
          requireUppercase: false,
          requireNumbers: false,
          requireSpecialCharacters: false,
        });
      expect(res.status).toBe(200);
    });

    it('POST /users: should accept relaxed password (abcdef) through ValidationPipe and runtime check', async () => {
      const email = `user-relaxed-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Relaxed User',
          email,
          password: 'abcdef', // 6 lowercase chars, no digits/special
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      createdUserIds.push(res.body.id);
    });

    it('POST /users: should reject password shorter than relaxed minLength (5 chars)', async () => {
      const email = `user-tooshort-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Short User',
          email,
          password: 'abcde', // 5 chars, less than 6
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least 6 characters long/i);
    });

    it('POST /owners: should accept relaxed password (abcdef)', async () => {
      const email = `owner-relaxed-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/owners')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Relaxed Owner',
          email,
          password: 'abcdef',
          location: 'Daun Penh',
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      createdUserIds.push(res.body.id);
    });

    it('POST /collectors: should accept relaxed password (abcdef)', async () => {
      const email = `collector-relaxed-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/collectors')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Relaxed Collector',
          email,
          password: 'abcdef',
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      createdUserIds.push(res.body.id);
    });

    it('POST /owners/:id/reset-password: should reset password using relaxed policy', async () => {
      const res = await request(app.getHttpServer())
        .post(`/owners/${testOwnerId}/reset-password`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          newPassword: 'abcdef',
        });

      expect(res.status).toBe(201);
      expect(res.body.message).toContain('reset successfully');
    });

    it('PATCH /users/change-password: should change password using relaxed policy', async () => {
      const res = await request(app.getHttpServer())
        .patch('/users/change-password')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          currentPassword: 'abcdef',
          newPassword: 'fedcba', // also 6 lowercase chars
        });

      expect(res.status).toBe(200);
      expect(res.body.message).toContain('successfully');
    });
  });

  describe('Strengthened Password Policy', () => {
    beforeAll(async () => {
      // Configure strengthened policy: minLength: 10, uppercase, numbers, special characters
      const res = await request(app.getHttpServer())
        .patch('/settings/authentication')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          passwordMinLength: 10,
          requireUppercase: true,
          requireNumbers: true,
          requireSpecialCharacters: true,
        });
      expect(res.status).toBe(200);
    });

    it('POST /users: should reject password failing minLength (10 chars)', async () => {
      const email = `user-str-short-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Short User',
          email,
          password: 'Pass1!', // 6 chars < 10
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least 10 characters long/i);
    });

    it('POST /users: should reject password missing uppercase letter', async () => {
      const email = `user-str-noupper-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'No Upper User',
          email,
          password: 'lowercase10!', // 12 chars, number, special, NO uppercase
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least one uppercase letter/i);
    });

    it('POST /users: should reject password missing lowercase letter', async () => {
      const email = `user-str-nolower-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'No Lower User',
          email,
          password: 'UPPERCASE10!', // 12 chars, uppercase, number, special, NO lowercase
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least one lowercase letter/i);
    });

    it('POST /users: should reject password missing numeric digit', async () => {
      const email = `user-str-nonum-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'No Num User',
          email,
          password: 'NoNumbersHere!', // 14 chars, uppercase, special, NO digit
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least one numeric digit/i);
    });

    it('POST /users: should reject password missing special character', async () => {
      const email = `user-str-nospec-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'No Special User',
          email,
          password: 'NoSpecialChar10', // 15 chars, uppercase, digit, NO special
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/at least one special character/i);
    });

    it('POST /users: should accept password meeting all strengthened policy requirements', async () => {
      const email = `user-str-ok-${Date.now()}@pwdpolicy-test.com`;
      const res = await request(app.getHttpServer())
        .post('/users')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          name: 'Strong User',
          email,
          password: 'StrongP@ssw0rd!', // 15 chars, uppercase, digit, special
          role: UserRole.COLLECTOR,
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      createdUserIds.push(res.body.id);
    });

    it('POST /owners/:id/reset-password: should enforce strengthened policy', async () => {
      // Weak password should be rejected
      const weakRes = await request(app.getHttpServer())
        .post(`/owners/${testOwnerId}/reset-password`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          newPassword: 'abcdef',
        });
      expect(weakRes.status).toBe(400);

      // Strong password should succeed
      const strongRes = await request(app.getHttpServer())
        .post(`/owners/${testOwnerId}/reset-password`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          newPassword: 'ResetStrongPass1!',
        });
      expect(strongRes.status).toBe(201);
    });

    it('PATCH /users/change-password: should enforce strengthened policy', async () => {
      // Weak password should be rejected
      const weakRes = await request(app.getHttpServer())
        .patch('/users/change-password')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          currentPassword: 'ResetStrongPass1!',
          newPassword: 'abcdef',
        });
      expect(weakRes.status).toBe(400);

      // Strong password should succeed
      const strongRes = await request(app.getHttpServer())
        .patch('/users/change-password')
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          currentPassword: 'ResetStrongPass1!',
          newPassword: 'NewStrongP@ss2!',
        });
      expect(strongRes.status).toBe(200);
      expect(strongRes.body.message).toContain('successfully');
    });
  });
});
