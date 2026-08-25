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
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Response } from 'express';
import { AlertsService, RequestUser } from './alerts.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { QueryAlertsDto } from './dto/query-alerts.dto';
import { CreateAlertDto } from './dto/create-alert.dto';
import { ResolveAlertDto } from './dto/resolve-alert.dto';
import { BulkResolveAlertsDto } from './dto/bulk-resolve-alerts.dto';
import { ExportAlertsDto, ExportFormat } from './dto/export-alerts.dto';

@ApiTags('Alerts')
@ApiBearerAuth('JWT-auth')
@Controller('alerts')
@UseGuards(JwtAuthGuard)
export class AlertsController {
  constructor(private readonly alertsService: AlertsService) {}

  /**
   * GET /alerts
   * Get paginated alerts with flexible filtering and sorting
   */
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

  /**
   * GET /alerts/unresolved
   * Fast access for only active (unresolved) alerts
   */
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

  /**
   * GET /alerts/stats
   * Get statistical breakdown and severity counts
   */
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

  /**
   * GET /alerts/export
   * Download / export alerts log in CSV or JSON format
   */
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

  /**
   * POST /alerts
   * Manually create / report an incident or alert
   */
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

  /**
   * PATCH /alerts/bulk-resolve
   * Clear / resolve multiple incidents at once
   */
  @Patch('bulk-resolve')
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

  /**
   * PATCH /alerts/:id/resolve
   * Mark a single alert as resolved
   */
  @Patch(':id/resolve')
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
