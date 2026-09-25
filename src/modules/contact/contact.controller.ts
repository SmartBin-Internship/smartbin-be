import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ContactService } from './contact.service';
import { CreateContactMessageDto } from './dto/create-contact-message.dto';

@ApiTags('Public')
@Controller('public/contact')
// Guard is applied here rather than as an APP_GUARD so the rate limit covers
// this one route, not every endpoint in the API.
@UseGuards(ThrottlerGuard)
export class ContactController {
  constructor(private readonly contactService: ContactService) {}

  /**
   * Unauthenticated, like the rest of `/public/*`, so it is rate limited per
   * IP: without a cap anyone could drive the form in a loop and flood the
   * inbox. Three a minute is well above what a real visitor needs.
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  @Throttle({ contact: { limit: 3, ttl: 60_000 } })
  @ApiOperation({ summary: 'Forward a public contact enquiry to the team' })
  @ApiResponse({ status: 200, description: 'Message forwarded' })
  @ApiResponse({ status: 429, description: 'Too many messages from this IP' })
  @ApiResponse({ status: 503, description: 'Mail delivery unavailable' })
  send(@Body() dto: CreateContactMessageDto) {
    return this.contactService.send(dto);
  }
}
