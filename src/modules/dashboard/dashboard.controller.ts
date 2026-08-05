import {
  Controller,
  Get,
  Query,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { DashboardService } from './dashboard.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Dashboard')
@ApiBearerAuth('JWT-auth')
@Controller('dashboard')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class DashboardController {
  constructor(private readonly dashboardService: DashboardService) {}

  private parseLimit(limit?: string): number {
    if (limit === undefined || limit === null || limit === '') {
      return 10;
    }
    const trimmed = String(limit).trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new BadRequestException(
        'Limit parameter must be an integer between 1 and 100',
      );
    }
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw new BadRequestException(
        'Limit parameter must be an integer between 1 and 100',
      );
    }
    return parsed;
  }

  @ApiOperation({ summary: 'Get high-level dashboard metrics (KPIs)' })
  @Get('stats')
  @UseGuards(JwtAuthGuard)
  async getStats() {
    return this.dashboardService.getStats();
  }

  @ApiOperation({ summary: 'Get bin coordinates and statuses for Network Map' })
  @Get('map')
  @UseGuards(JwtAuthGuard)
  async getMapBins() {
    return this.dashboardService.getMapBins();
  }

  @ApiOperation({ summary: 'Get active alerts for dashboard sidebar' })
  @Get('alerts')
  @UseGuards(JwtAuthGuard)
  async getActiveAlerts(@Query('limit') limit?: string) {
    const validLimit = this.parseLimit(limit);
    return this.dashboardService.getActiveAlerts(validLimit);
  }

  @ApiOperation({ summary: 'Get recent system activities' })
  @Get('activities')
  @UseGuards(JwtAuthGuard)
  async getRecentActivities(@Query('limit') limit?: string) {
    const validLimit = this.parseLimit(limit);
    return this.dashboardService.getRecentActivities(validLimit);
  }

  @ApiOperation({
    summary:
      'Get historical analytics and telemetry trends for admin dashboard',
  })
  @Get('analytics')
  @UseGuards(JwtAuthGuard)
  async getAnalytics() {
    return this.dashboardService.getAnalytics();
  }
}
