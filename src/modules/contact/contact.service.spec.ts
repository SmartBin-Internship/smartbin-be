import { Test, TestingModule } from '@nestjs/testing';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { ContactService } from './contact.service';
import { MailService } from './mail.service';

describe('ContactService', () => {
  let service: ContactService;

  const mailService = { sendContactMessage: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ContactService,
        { provide: MailService, useValue: mailService },
      ],
    }).compile();

    service = module.get(ContactService);

    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  const dto = {
    email: 'visitor@example.com',
    subject: 'Product & pricing',
    message: 'How much is a pilot deployment?',
  };

  it('forwards the enquiry and echoes the reply address', async () => {
    mailService.sendContactMessage.mockResolvedValue(undefined);

    await expect(service.send(dto)).resolves.toEqual({
      delivered: true,
      replyTo: 'visitor@example.com',
    });

    expect(mailService.sendContactMessage).toHaveBeenCalledWith(dto);
  });

  // Nothing is persisted, so a swallowed failure would leave the visitor
  // believing a message that never left the building had been sent.
  it('reports a delivery failure as 503', async () => {
    mailService.sendContactMessage.mockRejectedValue(new Error('SMTP down'));

    await expect(service.send(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  // The failure names the inbox and can carry SMTP detail, so it is logged
  // rather than returned to an anonymous caller.
  it('keeps the underlying reason out of the response', async () => {
    mailService.sendContactMessage.mockRejectedValue(
      new Error('535 auth failed for owner@gmail.com'),
    );

    await expect(service.send(dto)).rejects.toThrow(
      'We could not send your message right now. Please try again shortly.',
    );
    expect(Logger.prototype.error).toHaveBeenCalled();
  });

  it('logs a non-Error rejection', async () => {
    mailService.sendContactMessage.mockRejectedValue('socket hang up');

    await expect(service.send(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.stringContaining('visitor@example.com'),
      'socket hang up',
    );
  });
});
