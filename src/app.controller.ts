import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  HttpCode,
  HttpStatus,
  Optional,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppService } from './app.service';
import { Public } from './common/decorators/public.decorator';
import { BypassMaintenance } from './common/decorators/bypass-maintenance.decorator';
import { ChirpstackApiKeyGuard } from './common/guards/chirpstack-api-key.guard';
import { IotService } from './modules/iot/iot.service';
import { ChirpStackUplinkDto } from './modules/iot/dto/chirpstack-uplink.dto';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional() private readonly iotService?: IotService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  /**
   * Fallback webhook handler in case ChirpStack HTTP integration was configured
   * with the root URL (e.g. https://xxx.ngrok-free.app/?event=up) instead of /iot/events.
   */
  @Post()
  @Public()
  @BypassMaintenance()
  @UseGuards(ChirpstackApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @UsePipes(
    new ValidationPipe({
      whitelist: false,
      forbidNonWhitelisted: false,
      transform: false,
    }),
  )
  async handleRootWebhook(
    @Body() payload: ChirpStackUplinkDto,
    @Query('event') eventQuery?: string,
  ) {
    if (this.iotService) {
      const event = eventQuery || 'up';
      return this.iotService.handleChirpstackEvent(event, payload);
    }
    return { status: 'acknowledged' };
  }
}
