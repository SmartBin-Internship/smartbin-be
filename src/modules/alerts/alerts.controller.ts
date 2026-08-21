import {
  Controller,
  Get,
  Patch,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { AlertsService, RequestUser } from './alerts.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('alerts')
@UseGuards(JwtAuthGuard)
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  /**
   * GET /alerts
   * Get all alerts for the current owner
   */
  @Get()
  findAll(@CurrentUser() user: RequestUser) {
    return this.alertsService.findAllForUser(user);
  }

  /**
   * GET /alerts/unresolved
   * Get only active (not resolved) alerts
   */
  @Get('unresolved')
  findUnresolved(@CurrentUser() user: RequestUser) {
    return this.alertsService.findUnresolvedForUser(user);
  }

  /**
   * PATCH /alerts/:id/resolve
   * Mark an alert as resolved
   */
  @Patch(':id/resolve')
  resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.alertsService.resolve(id, user);
  }
}
