import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ContactController } from './contact.controller';
import { ContactService } from './contact.service';
import { MailService } from './mail.service';

@Module({
  imports: [
    // Named `contact` so `@Throttle({ contact: ... })` on the controller can
    // override these defaults per route.
    //
    // Counters use the default in-memory storage, so the 3/min cap holds per
    // process and resets on restart. That is enough while the API runs as a
    // single instance; if it is ever scaled out, switch to a shared store
    // (e.g. `@nest-lab/throttler-storage-redis`) or each replica will allow
    // its own 3/min.
    // TODO: move to Redis-backed throttler storage before running >1 replica.
    ThrottlerModule.forRoot([{ name: 'contact', ttl: 60_000, limit: 3 }]),
  ],
  controllers: [ContactController],
  providers: [ContactService, MailService],
})
export class ContactModule {}
