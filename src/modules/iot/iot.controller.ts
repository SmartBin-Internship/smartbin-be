import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { BypassMaintenance } from '../../common/decorators/bypass-maintenance.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ChirpstackApiKeyGuard } from '../../common/guards/chirpstack-api-key.guard';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { IotService } from './iot.service';
import { ChirpStackUplinkDto } from './dto/chirpstack-uplink.dto';

import { ChirpstackBridgeService } from './chirpstack-bridge.service';
import type { RequestUser } from './chirpstack-bridge.service';

@ApiTags('IoT / ChirpStack')
@Controller('iot')
@UsePipes(
  new ValidationPipe({
    whitelist: false,
    forbidNonWhitelisted: false,
    transform: true,
  }),
)
export class IotController {
  constructor(
    private readonly iotService: IotService,
    private readonly configService: ConfigService,
    private readonly chirpstackBridgeService: ChirpstackBridgeService,
  ) {}

  /**
   * Manually trigger immediate gateway synchronization with ChirpStack.
   * Requires an administrator JWT role (Super Admin or Sub-Admin).
   * Sub-Admins only sync and receive results for gateways in their district.
   */
  @Get('sync/gateways')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Synchronize gateway online status and last-seen timestamps from ChirpStack (Administrator only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Gateways successfully synchronized with ChirpStack',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Missing or invalid JWT access token',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden - Requires administrator role (Super Admin or Sub-Admin)',
  })
  async syncGateways(@CurrentUser() user: RequestUser) {
    return this.chirpstackBridgeService.syncGatewaysByUser(user);
  }

  @Post('sync/gateways')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Trigger immediate gateway synchronization with ChirpStack (Administrator only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Gateways successfully synchronized with ChirpStack',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Missing or invalid JWT access token',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden - Requires administrator role (Super Admin or Sub-Admin)',
  })
  async triggerSyncGateways(@CurrentUser() user: RequestUser) {
    return this.chirpstackBridgeService.syncGatewaysByUser(user);
  }

  /**
   * Health check for GET requests (e.g. when opening ngrok link in browser).
   */
  @Get(['', 'events', 'chirpstack', 'webhook'])
  @Public()
  @BypassMaintenance()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Health check endpoint for ChirpStack IoT integration',
  })
  healthCheck() {
    return {
      status: 'healthy',
      service: 'ChirpStack IoT Integration',
      endpoint: '/iot/events',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Primary ChirpStack HTTP Integration Webhook Endpoint.
   * ChirpStack makes POST requests to this URL (e.g. /iot/events?event=up).
   */
  @Post('events')
  @Public()
  @BypassMaintenance()
  @UseGuards(ChirpstackApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Receive events and uplinks from ChirpStack HTTP integration',
    description:
      'ChirpStack forwards device uplinks, joins, and telemetry to this endpoint. Telemetry ingestion requires machine authentication. Provide a valid machine API key (GATEWAY_API_KEY or CHIRPSTACK_API_KEY) via x-api-key header or Authorization Bearer token. Unauthenticated requests are rejected (fail closed).',
  })
  @ApiQuery({
    name: 'event',
    required: false,
    description: 'ChirpStack event type (e.g. "up", "join", "status")',
    example: 'up',
  })
  @ApiHeader({
    name: 'x-api-key',
    required: false,
    description:
      'Required machine API key for ChirpStack / IoT integration (configured as GATEWAY_API_KEY or CHIRPSTACK_API_KEY). Also accepts x-chirpstack-key, x-gateway-key, or Authorization Bearer token.',
  })
  @ApiResponse({ status: 200, description: 'Event processed successfully' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid machine API key',
  })
  async handleEvents(
    @Body() payload: ChirpStackUplinkDto,
    @Query('event') eventQuery?: string,
  ) {
    const event = eventQuery || 'up';
    return this.iotService.handleChirpstackEvent(event, payload);
  }

  /**
   * Alias endpoints for convenience so that /iot, /iot/chirpstack, or /iot/webhook all work seamlessly.
   */
  @Post(['', 'chirpstack', 'webhook'])
  @Public()
  @BypassMaintenance()
  @UseGuards(ChirpstackApiKeyGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Alias webhook endpoint for ChirpStack',
    description:
      'Alias endpoint for ChirpStack events. Telemetry ingestion requires machine authentication via GATEWAY_API_KEY or CHIRPSTACK_API_KEY. Unauthenticated requests are rejected (fail closed).',
  })
  @ApiHeader({
    name: 'x-api-key',
    required: false,
    description:
      'Required machine API key for ChirpStack / IoT integration (configured as GATEWAY_API_KEY or CHIRPSTACK_API_KEY). Also accepts x-chirpstack-key, x-gateway-key, or Authorization Bearer token.',
  })
  @ApiResponse({ status: 200, description: 'Event processed successfully' })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid machine API key',
  })
  async handleAlias(
    @Body() payload: ChirpStackUplinkDto,
    @Query('event') eventQuery?: string,
  ) {
    const event = eventQuery || 'up';
    return this.iotService.handleChirpstackEvent(event, payload);
  }
}
