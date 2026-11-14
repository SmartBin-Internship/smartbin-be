import {
  Controller,
  Get,
  Query,
  Res,
  UseGuards,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { AnalyticsService } from './analytics.service';
import type { RequestUser } from './analytics.service';
import { AnalyticsFilterDto } from './dto/analytics-filter.dto';
import { ExportFormat, ExportReportDto } from './dto/export-report.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Analytics')
@ApiBearerAuth('JWT-auth')
@Controller('analytics')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN, UserRole.OWNER)
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  /**
   * 1. View Platform Statistics
   */
  @Get('platform-stats')
  @ApiOperation({
    summary: 'Get Platform Statistics',
    description:
      'Aggregated overview of smartbins, gateways, user roles, waste metrics, and alert summaries with period-over-period comparisons. Filtered by owner for OWNER users.',
  })
  @ApiResponse({ status: 200, description: 'Platform statistics summary' })
  async getPlatformStats(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getPlatformStats(filterDto, user);
  }

  /**
   * 2. Monitor SmartBin and Gateway Usage
   */
  @Get('device-usage')
  @ApiOperation({
    summary: 'Monitor SmartBin and Gateway Usage',
    description:
      'Detailed device usage analytics including fill level distributions, battery health, status breakdown, top utilized bins, and gateway connectivity density. Filtered by owner for OWNER users.',
  })
  @ApiResponse({ status: 200, description: 'Device usage analytics' })
  async getDeviceUsage(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getDeviceUsage(filterDto, user);
  }

  /**
   * 3. View Owner Statistics
   */
  @Get('owners')
  @ApiOperation({
    summary: 'Get Owner Statistics',
    description:
      'Owner leaderboard and aggregate operational statistics. If called by an OWNER, strictly returns only the authenticated owner details and statistics.',
  })
  @ApiResponse({ status: 200, description: 'Owner operational analytics' })
  async getOwnerAnalytics(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getOwnerAnalytics(filterDto, user);
  }

  /**
   * 4. Analyze Platform Performance
   */
  @Get('performance')
  @ApiOperation({
    summary: 'Analyze Platform Performance',
    description:
      'Platform SLA metrics including overflow prevention efficiency, Mean Time to Resolve (MTTR) alerts, resolution rate by severity, collection efficiency, and telemetry signal health. Filtered by owner for OWNER users.',
  })
  @ApiResponse({ status: 200, description: 'Platform performance metrics' })
  async getPlatformPerformance(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getPlatformPerformance(filterDto, user);
  }

  /**
   * 5. Top KPI metric cards (Preserved endpoint)
   */
  @Get('kpis')
  @ApiOperation({ summary: 'Get KPI Summary for Analytics & Reports' })
  @ApiResponse({ status: 200, description: 'Aggregated KPI metrics' })
  async getKpis(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getKpiSummary(filterDto, user);
  }

  /**
   * 6. Weekly Fill Rate & Pickup Trends (Preserved endpoint)
   */
  @Get('trends')
  @ApiOperation({ summary: 'Get Weekly Fill Rate & Pickup Trends' })
  @ApiResponse({ status: 200, description: 'Daily trend statistics' })
  async getTrends(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getWeeklyTrends(filterDto, user);
  }

  /**
   * 7. District-level table breakdown (Preserved endpoint)
   */
  @Get('districts')
  @ApiOperation({ summary: 'Get District Level Analytics' })
  @ApiResponse({ status: 200, description: 'District breakdown analytics' })
  async getDistrictAnalytics(
    @Query() filterDto: AnalyticsFilterDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.analyticsService.getDistrictAnalytics(filterDto, user);
  }

  /**
   * 8. Export Analytics Report as CSV or PDF (Enhanced endpoint)
   */
  @Get('export')
  @ApiOperation({ summary: 'Export Analytics Report as CSV or PDF' })
  @ApiResponse({ status: 200, description: 'Streamable report file' })
  async exportReport(
    @Query() exportDto: ExportReportDto,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user: RequestUser,
  ): Promise<StreamableFile> {
    const format = exportDto.format || ExportFormat.CSV;
    const { stream, filename, contentType } =
      await this.analyticsService.exportReport(exportDto, format, user);

    res.set({
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${filename}"`,
    });

    return new StreamableFile(stream);
  }
}
