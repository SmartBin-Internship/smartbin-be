import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { LoginRateLimiterGuard } from '../src/modules/auth/guards/login-rate-limiter.guard';

describe('Login Rate Limiter & X-Forwarded-For Protection (e2e)', () => {
  let app: NestExpressApplication;
  let guard: LoginRateLimiterGuard;

  beforeAll(async () => {
    process.env.LOGIN_RATE_LIMIT_MAX = '3';
    process.env.LOGIN_RATE_LIMIT_TTL = '60';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    await app.init();

    guard = app.get(LoginRateLimiterGuard);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    // Reset rate limiter cache before each test
    (guard as any).cache.clear();
  });

  describe('Untrusted Peer (Default / No trust proxy)', () => {
    it('should ignore varying spoofed X-Forwarded-For headers from untrusted peer and enforce rate limit on connection IP', async () => {
      // Attacker sends 3 failed login attempts with different fake X-Forwarded-For IPs
      const spoofedIps = ['203.0.113.10', '203.0.113.20', '203.0.113.30'];

      for (const fakeIp of spoofedIps) {
        const res = await request(app.getHttpServer())
          .post('/auth/login')
          .set('X-Forwarded-For', fakeIp)
          .send({
            email: 'attacker-test@example.com',
            password: 'WrongPassword123!',
          });

        // First 3 requests should pass the guard and reach auth service (401 Unauthorized)
        expect(res.status).toBe(401);
      }

      // 4th request with yet another fresh spoofed IP
      const fourthRes = await request(app.getHttpServer())
        .post('/auth/login')
        .set('X-Forwarded-For', '203.0.113.99')
        .send({
          email: 'attacker-test@example.com',
          password: 'WrongPassword123!',
        });

      // Because Express ignores untrusted X-Forwarded-For, all requests map to the same connection peer IP.
      // The 4th request exceeds the limit (3) and must be rejected with 429 Too Many Requests!
      expect(fourthRes.status).toBe(429);
      expect(fourthRes.body.message).toContain(
        'Too many login attempts from this IP',
      );
      expect(fourthRes.headers['retry-after']).toBeDefined();
    });
  });

  describe('Trusted Proxy Enabled', () => {
    let trustedApp: NestExpressApplication;
    let trustedGuard: LoginRateLimiterGuard;

    beforeAll(async () => {
      const moduleFixture: TestingModule = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      trustedApp =
        moduleFixture.createNestApplication<NestExpressApplication>();
      // Explicitly configure trust proxy for loopback (supertest connection peer)
      trustedApp.set('trust proxy', 'loopback');
      await trustedApp.init();

      trustedGuard = trustedApp.get(LoginRateLimiterGuard);
    });

    afterAll(async () => {
      if (trustedApp) {
        await trustedApp.close();
      }
    });

    beforeEach(() => {
      (trustedGuard as any).cache.clear();
    });

    it('should respect validated client IP from X-Forwarded-For when connection comes from trusted proxy', async () => {
      // When trusted proxy is configured, requests with different client IPs are separated
      const clientA = '198.51.100.1';
      const clientB = '198.51.100.2';

      // Client A uses up all 3 attempts
      for (let i = 0; i < 3; i++) {
        const res = await request(trustedApp.getHttpServer())
          .post('/auth/login')
          .set('X-Forwarded-For', clientA)
          .send({
            email: 'user-a@example.com',
            password: 'WrongPassword123!',
          });
        expect(res.status).toBe(401);
      }

      // Client A's 4th attempt is rate-limited (429)
      const resA = await request(trustedApp.getHttpServer())
        .post('/auth/login')
        .set('X-Forwarded-For', clientA)
        .send({
          email: 'user-a@example.com',
          password: 'WrongPassword123!',
        });
      expect(resA.status).toBe(429);

      // Client B should NOT be rate-limited because it is a distinct validated client IP through the trusted proxy
      const resB = await request(trustedApp.getHttpServer())
        .post('/auth/login')
        .set('X-Forwarded-For', clientB)
        .send({
          email: 'user-b@example.com',
          password: 'WrongPassword123!',
        });
      expect(resB.status).toBe(401);
    });
  });
});
