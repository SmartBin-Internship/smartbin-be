import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import { MailService } from './mail.service';

jest.mock('nodemailer', () => ({ createTransport: jest.fn() }));

const mockedCreateTransport = createTransport as jest.MockedFunction<
  typeof createTransport
>;

describe('MailService', () => {
  const sendMail = jest.fn();

  let values: Record<string, string | undefined>;

  const build = async (): Promise<MailService> => {
    const config = {
      get: (key: string, fallback?: string) => values[key] ?? fallback,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [MailService, { provide: ConfigService, useValue: config }],
    }).compile();

    return module.get(MailService);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCreateTransport.mockReturnValue({
      sendMail,
    } as unknown as ReturnType<typeof createTransport>);

    values = {
      MAIL_USER: 'robot@gmail.com',
      MAIL_PASS: 'app-password',
      MAIL_TO: 'owner@gmail.com',
    };
  });

  const payload = {
    email: 'visitor@example.com',
    subject: 'Product & pricing',
    message: 'How much is a pilot deployment?',
  };

  describe('recipient', () => {
    it('is MAIL_TO when set', async () => {
      expect((await build()).recipient).toBe('owner@gmail.com');
    });

    // A single-mailbox setup only fills in the credentials, so sending to
    // itself has to be the default rather than an empty `to`.
    it('falls back to MAIL_USER when MAIL_TO is unset', async () => {
      values.MAIL_TO = undefined;
      expect((await build()).recipient).toBe('robot@gmail.com');
    });

    // Copying `.env.example` as-is leaves `MAIL_TO=`, which ConfigService
    // returns as '' rather than undefined.
    it('falls back to MAIL_USER when MAIL_TO is empty', async () => {
      values.MAIL_TO = '';
      const service = await build();
      expect(service.recipient).toBe('robot@gmail.com');
      expect(service.isConfigured()).toBe(true);
    });

    it('falls back to MAIL_USER when MAIL_TO is only whitespace', async () => {
      values.MAIL_TO = '   ';
      expect((await build()).recipient).toBe('robot@gmail.com');
    });

    it('is empty when nothing is configured', async () => {
      values = {};
      expect((await build()).recipient).toBe('');
    });
  });

  describe('isConfigured', () => {
    it('is true once user, password and recipient are present', async () => {
      expect((await build()).isConfigured()).toBe(true);
    });

    it('is false when the password is missing', async () => {
      values.MAIL_PASS = undefined;
      expect((await build()).isConfigured()).toBe(false);
    });

    it('is false when the user is missing', async () => {
      values.MAIL_USER = undefined;
      expect((await build()).isConfigured()).toBe(false);
    });

    it('treats blank credentials as missing', async () => {
      values.MAIL_USER = '';
      values.MAIL_PASS = ' ';
      expect((await build()).isConfigured()).toBe(false);
    });
  });

  describe('sendContactMessage', () => {
    // Without credentials nodemailer would fail deep inside the SMTP
    // handshake; failing up front names the actual problem.
    it('refuses to send when mail is not configured', async () => {
      values.MAIL_PASS = undefined;
      const service = await build();

      await expect(service.sendContactMessage(payload)).rejects.toThrow(
        'Mail is not configured',
      );
      expect(mockedCreateTransport).not.toHaveBeenCalled();
    });

    // Gmail rewrites `From` to the authenticated account, so the visitor's
    // address has to ride in `Reply-To` for a reply to reach them.
    it('sends from the account and replies to the visitor', async () => {
      const service = await build();

      await service.sendContactMessage(payload);

      expect(sendMail).toHaveBeenCalledTimes(1);
      const mail = sendMail.mock.calls[0][0] as Record<string, string>;

      expect(mail.from).toBe('"Smart Bin website" <robot@gmail.com>');
      expect(mail.to).toBe('owner@gmail.com');
      expect(mail.replyTo).toBe('visitor@example.com');
      expect(mail.subject).toBe('[Smart Bin] Product & pricing');
      expect(mail.text).toContain('How much is a pilot deployment?');
      expect(mail.text).toContain('visitor@example.com');
    });

    it('escapes markup in the visitor-supplied values', async () => {
      const service = await build();

      await service.sendContactMessage({
        ...payload,
        message: '<script>alert("x")</script>',
      });

      const mail = sendMail.mock.calls[0][0] as Record<string, string>;

      expect(mail.html).not.toContain('<script>');
      expect(mail.html).toContain('&lt;script&gt;');
      expect(mail.html).toContain('&quot;');
      expect(mail.html).toContain('Product &amp; pricing');
    });

    it('uses STARTTLS on 587 and implicit TLS on 465', async () => {
      values.MAIL_PORT = '587';
      await (await build()).sendContactMessage(payload);
      expect(mockedCreateTransport.mock.calls[0][0]).toMatchObject({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
      });

      jest.clearAllMocks();
      mockedCreateTransport.mockReturnValue({
        sendMail,
      } as unknown as ReturnType<typeof createTransport>);

      values.MAIL_PORT = '465';
      await (await build()).sendContactMessage(payload);
      expect(mockedCreateTransport.mock.calls[0][0]).toMatchObject({
        port: 465,
        secure: true,
      });
    });

    it('uses the Gmail defaults when host and port are blank', async () => {
      values.MAIL_HOST = '';
      values.MAIL_PORT = '';
      await (await build()).sendContactMessage(payload);
      expect(mockedCreateTransport.mock.calls[0][0]).toMatchObject({
        host: 'smtp.gmail.com',
        port: 587,
        secure: false,
      });
    });

    // One connection pool per process, not one per enquiry.
    it('reuses the transporter across sends', async () => {
      const service = await build();

      await service.sendContactMessage(payload);
      await service.sendContactMessage(payload);

      expect(mockedCreateTransport).toHaveBeenCalledTimes(1);
      expect(sendMail).toHaveBeenCalledTimes(2);
    });

    it('propagates an SMTP failure', async () => {
      sendMail.mockRejectedValueOnce(new Error('535 auth failed'));
      const service = await build();

      await expect(service.sendContactMessage(payload)).rejects.toThrow(
        '535 auth failed',
      );
    });
  });
});
