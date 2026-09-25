import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CreateContactMessageDto } from './dto/create-contact-message.dto';
import { MailService } from './mail.service';

export interface ContactMessageResult {
  delivered: true;
  /** Echoed back so the form can name the address it will be answered on. */
  replyTo: string;
}

/**
 * Forwards public enquiries straight to the team inbox. Nothing is persisted —
 * the sent email is the only record, so a failed send has to reach the visitor
 * rather than being swallowed into a success they would trust.
 */
@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);

  constructor(private readonly mailService: MailService) {}

  async send(dto: CreateContactMessageDto): Promise<ContactMessageResult> {
    try {
      await this.mailService.sendContactMessage(dto);
    } catch (error) {
      // The reason belongs in the logs, not in the response: it names the
      // inbox and can carry SMTP detail an anonymous caller should not see.
      this.logger.error(
        `Failed to forward contact message from ${dto.email}`,
        error instanceof Error ? error.stack : String(error),
      );

      throw new ServiceUnavailableException(
        'We could not send your message right now. Please try again shortly.',
      );
    }

    return { delivered: true, replyTo: dto.email };
  }
}
