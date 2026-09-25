import { Test, TestingModule } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { ContactModule } from '../src/modules/contact/contact.module';
import { MailService } from '../src/modules/contact/mail.service';
import { ValidationPipe } from '../src/common/pipes/validation.pipe';

/**
 * Boots only ContactModule (no DB needed) with SMTP stubbed out, so this
 * exercises the real ThrottlerGuard wiring on `POST /public/contact`.
 */
describe('Contact rate limit (e2e)', () => {
  let app: NestExpressApplication;
  const sendContactMessage = jest.fn().mockResolvedValue(undefined);

  const validBody = {
    email: 'visitor@example.com',
    subject: 'Pricing',
    message: 'Hello, I would like a quote please.',
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [ContactModule],
    })
      .overrideProvider(MailService)
      .useValue({ sendContactMessage })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.useGlobalPipes(new ValidationPipe());
    await app.init();
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('rejects the fourth valid message from one IP within a minute with 429', async () => {
    for (let i = 0; i < 3; i++) {
      const res = await request(app.getHttpServer())
        .post('/public/contact')
        .send(validBody);
      expect(res.status).toBe(200);
    }

    const fourth = await request(app.getHttpServer())
      .post('/public/contact')
      .send(validBody);

    expect(fourth.status).toBe(429);
    // The blocked request must never reach SMTP.
    expect(sendContactMessage).toHaveBeenCalledTimes(3);
  });
});
