import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AlertsService } from './alerts.service';
import type { RequestUser } from './alerts.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { QueryAlertsDto } from './dto/query-alerts.dto';
import { CreateAlertDto } from './dto/create-alert.dto';
import { ResolveAlertDto } from './dto/resolve-alert.dto';
import { BulkResolveAlertsDto } from './dto/bulk-resolve-alerts.dto';
import { AcknowledgeAlertDto } from './dto/acknowledge-alert.dto';
import { BatchAcknowledgeAlertsDto } from './dto/batch-acknowledge-alerts.dto';
import { ExportAlertsDto, ExportFormat } from './dto/export-alerts.dto';
import { AuditLog } from '../activity-logs/decorators/audit-log.decorator';
import { AuditLogInterceptor } from '../activity-logs/interceptors/audit-log.interceptor';
import {
  ActivityAction,
  ActivityResource,
} from '../activity-logs/enums/activity-action.enum';

@ApiTags('Alerts')
@ApiBearerAuth('JWT-auth')
@Controller('alerts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SUB_ADMIN,
  UserRole.TECHNICIAN,
  UserRole.OWNER,
)
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  @Get()
  @ApiOperation({
    summary: 'Query alerts',
    description:
      'Access current and past alerts with filtering by status, type, severity, origin, and timeframe.',
  })
  @ApiResponse({ status: 200, description: 'Paginated list of alerts' })
  findAll(@Query() query: QueryAlertsDto, @CurrentUser() user: RequestUser) {
    return this.alertsService.findAll(query, user);
  }

  @Get('unresolved')
  @ApiOperation({
    summary: 'Get active alerts',
    description:
      'Quick shortcut to fetch only unresolved alerts for the current user.',
  })
  @ApiResponse({ status: 200, description: 'List of unresolved alerts' })
  findUnresolved(@CurrentUser() user: RequestUser) {
    return this.alertsService.findUnresolvedForUser(user);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Get alerts statistics',
    description:
      'Get aggregate counts of active alerts, severity breakdown, and category breakdown.',
  })
  @ApiResponse({ status: 200, description: 'Alert statistics summary' })
  getStats(@CurrentUser() user: RequestUser) {
    return this.alertsService.getStats(user);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export alerts log data',
    description:
      'Download historical alerts in CSV or JSON format for reporting and auditing.',
  })
  @ApiResponse({ status: 200, description: 'File download or JSON export' })
  async exportAlerts(
    @Query() query: ExportAlertsDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ) {
    const exported = await this.alertsService.exportAlerts(query, user);

    res.set({
      'Content-Type': exported.contentType,
      'Content-Disposition': `attachment; filename="${exported.filename}"`,
      'X-Total-Count': String(exported.totalCount),
    });

    if (exported.format === ExportFormat.JSON) {
      return res.json(exported.data);
    }

    return res.send(exported.data);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Report an incident / alert',
    description:
      'Manually register a damage report, sensor fault, or other bin incident.',
  })
  @ApiResponse({ status: 201, description: 'Alert successfully created' })
  create(@Body() dto: CreateAlertDto, @CurrentUser() user: RequestUser) {
    return this.alertsService.create(dto, user);
  }

  @Post('batch-ack')
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.ALERTS,
    action: ActivityAction.BATCH_ACK,
    details: 'Batch acknowledged alerts',
  })
  @ApiOperation({
    summary: 'Batch acknowledge alerts',
    description: 'Acknowledge multiple alerts at once by IDs.',
  })
  @ApiResponse({ status: 200, description: 'Batch acknowledgment result' })
  batchAcknowledge(
    @Body() dto: BatchAcknowledgeAlertsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.alertsService.batchAcknowledge(dto, user);
  }

  @Post(':id/ack')
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.ALERTS,
    action: ActivityAction.ACKNOWLEDGE,
    details: 'Acknowledged an alert',
  })
  @ApiOperation({
    summary: 'Acknowledge an individual alert',
    description: 'Mark a specific alert as acknowledged by the operator.',
  })
  @ApiResponse({ status: 200, description: 'Alert successfully acknowledged' })
  acknowledge(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
    @Body() dto?: AcknowledgeAlertDto,
  ) {
    return this.alertsService.acknowledge(id, user, dto);
  }

  @Patch('bulk-resolve')
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.ALERTS,
    action: ActivityAction.BULK_RESOLVE,
    details: 'Bulk resolved alerts',
  })
  @ApiOperation({
    summary: 'Bulk resolve alerts',
    description: 'Resolve multiple alerts at once by IDs or for an entire bin.',
  })
  @ApiResponse({ status: 200, description: 'Bulk resolution result' })
  bulkResolve(
    @Body() dto: BulkResolveAlertsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.alertsService.bulkResolve(dto, user);
  }

  @Patch(':id/resolve')
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.ALERTS,
    action: ActivityAction.RESOLVE,
    details: 'Resolved an alert',
  })
  @ApiOperation({
    summary: 'Resolve an individual alert',
    description:
      'Mark a specific alert as resolved with optional resolution notes.',
  })
  @ApiResponse({ status: 200, description: 'Resolved alert details' })
  resolve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResolveAlertDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.alertsService.resolve(id, user, dto);
  }
}
