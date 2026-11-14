import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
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
import type { Response } from 'express';
import { ActivityLogsService } from './activity-logs.service';
import type { RequestUser } from './activity-logs.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { QueryActivityLogsDto } from './dto/query-activity-logs.dto';
import {
  ExportActivityLogsDto,
  ExportFormat,
} from './dto/export-activity-logs.dto';

@ApiTags('Activity Logs')
@ApiBearerAuth('JWT-auth')
@Controller('activity-logs')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
export class ActivityLogsController {
  constructor(private readonly activityLogsService: ActivityLogsService) {}

  @Get()
  @ApiOperation({
    summary: 'Query activity audit logs',
    description:
      'Search and filter system audit trail logs by user, action, module, status, district, and date range.',
  })
  @ApiResponse({
    status: 200,
    description: 'Paginated list of activity audit logs',
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden — Administrators only',
  })
  findAll(
    @Query() query: QueryActivityLogsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.activityLogsService.findAll(query, user);
  }

  @Get('stats')
  @ApiOperation({
    summary: 'Get activity logs statistics',
    description:
      'Summary metrics for audit trail (total, success, failed, today, breakdown by module and action).',
  })
  @ApiResponse({
    status: 200,
    description: 'Activity logs summary metrics',
  })
  getStats(@CurrentUser() user: RequestUser) {
    return this.activityLogsService.getStats(user);
  }

  @Get('export')
  @ApiOperation({
    summary: 'Export activity logs',
    description: 'Download historical audit trail logs in CSV or JSON format.',
  })
  @ApiResponse({
    status: 200,
    description: 'Exported audit log data (CSV or JSON)',
  })
  async exportLogs(
    @Query() query: ExportActivityLogsDto,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ) {
    const exported = await this.activityLogsService.exportLogs(query, user);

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

  @Get(':id')
  @ApiOperation({
    summary: 'Get detailed activity log entry',
    description:
      'Retrieve complete details and payload metadata for a single audit record.',
  })
  @ApiResponse({
    status: 200,
    description: 'Detailed activity log record',
  })
  @ApiResponse({
    status: 404,
    description: 'Activity log not found',
  })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.activityLogsService.findOne(id, user);
  }
}
