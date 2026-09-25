import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';

export interface ContactMailPayload {
  email: string;
  subject: string;
  message: string;
}

/** Escape the five characters that would otherwise inject markup. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sends the public contact form's enquiries over SMTP.
 *
 * With Gmail this needs an App Password, not the account password, and 2-Step
 * Verification switched on to create one. Gmail also rewrites `From` to the
 * authenticated account, so the visitor's address goes in `Reply-To` instead —
 * replying from the inbox then answers the visitor, not ourselves.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  private transporter?: Transporter;

  constructor(private readonly config: ConfigService) {}

  /**
   * A `MAIL_*` value, or `undefined` when unset or blank. `.env.example`
   * ships keys like `MAIL_TO=`, which arrive as `''` rather than `undefined`,
   * so `??` alone would never fall back.
   */
  private read(key: string): string | undefined {
    return this.config.get<string>(key)?.trim() || undefined;
  }

  /** Inbox the enquiries are forwarded to. */
  get recipient(): string {
    return this.read('MAIL_TO') ?? this.read('MAIL_USER') ?? '';
  }

  /**
   * Whether credentials are present. False in local setups that never filled
   * in `MAIL_*`; since messages aren't stored, the request then fails with 503.
   */
  isConfigured(): boolean {
    return Boolean(
      this.read('MAIL_USER') && this.read('MAIL_PASS') && this.recipient,
    );
  }

  private getTransporter(): Transporter {
    if (!this.transporter) {
      const port = Number(this.read('MAIL_PORT') ?? '587');

      this.transporter = createTransport({
        host: this.read('MAIL_HOST') ?? 'smtp.gmail.com',
        port,
        // 465 is implicit TLS; 587 upgrades with STARTTLS.
        secure: port === 465,
        auth: {
          user: this.read('MAIL_USER'),
          pass: this.read('MAIL_PASS'),
        },
      });
    }

    return this.transporter;
  }

  async sendContactMessage(payload: ContactMailPayload): Promise<void> {
    if (!this.isConfigured()) {
      throw new Error(
        'Mail is not configured. Set MAIL_USER, MAIL_PASS and MAIL_TO.',
      );
    }

    const from = this.read('MAIL_USER')!;

    const text = [
      `From: ${payload.email}`,
      `Subject: ${payload.subject}`,
      '',
      payload.message,
    ].join('\n');

    const html = [
      `<p><strong>From:</strong> ${escapeHtml(payload.email)}</p>`,
      `<p><strong>Subject:</strong> ${escapeHtml(payload.subject)}</p>`,
      `<hr />`,
      `<p style="white-space: pre-wrap">${escapeHtml(payload.message)}</p>`,
    ].join('');

    await this.getTransporter().sendMail({
      from: `"Smart Bin website" <${from}>`,
      to: this.recipient,
      replyTo: payload.email,
      subject: `[Smart Bin] ${payload.subject}`,
      text,
      html,
    });

    this.logger.log(`Contact message forwarded to ${this.recipient}`);
  }
}
