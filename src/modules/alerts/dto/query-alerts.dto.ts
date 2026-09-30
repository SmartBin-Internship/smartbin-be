import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import {
  AlertType,
  AlertSeverity,
} from '../../../common/enums/alert-type.enum';

export { AlertType, AlertSeverity };

export enum AlertStatusFilter {
  ALL = 'all',
  ACTIVE = 'active',
  UNRESOLVED = 'unresolved',
  NEW = 'new',
  ACK = 'ack',
  ACKNOWLEDGED = 'acknowledged',
  RESOLVED = 'resolved',
}

export enum AlertCategoryFilter {
  ALL = 'all',
  CAPACITY = 'capacity', // bin_warning, bin_full
  CONNECTIVITY = 'connectivity', // bin_offline, battery_low
  HARDWARE = 'hardware', // sensor_fault
  INCIDENT = 'incident', // damage_reported
}

export enum AlertSortBy {
  TRIGGERED_AT = 'triggeredAt',
  RESOLVED_AT = 'resolvedAt',
  SEVERITY = 'severity',
  TYPE = 'type',
  BIN_NAME = 'binName',
}

export enum SortOrder {
  ASC = 'ASC',
  DESC = 'DESC',
}

export class QueryAlertsDto {
  @ApiPropertyOptional({
    description: 'Filter by resolution status',
    enum: AlertStatusFilter,
    default: AlertStatusFilter.ALL,
  })
  @IsOptional()
  @IsEnum(AlertStatusFilter)
  status?: AlertStatusFilter = AlertStatusFilter.ALL;

  @ApiPropertyOptional({
    description: 'Filter by specific alert type',
    enum: AlertType,
  })
  @IsOptional()
  @IsEnum(AlertType)
  type?: AlertType;

  @ApiPropertyOptional({
    description:
      'Filter by alert severity level (critical, high, warning, medium, low, info)',
  })
  @IsOptional()
  @IsString()
  severity?: string;

  @ApiPropertyOptional({
    description: 'Filter by functional alert category',
    enum: AlertCategoryFilter,
  })
  @IsOptional()
  @IsEnum(AlertCategoryFilter)
  category?: AlertCategoryFilter;

  @ApiPropertyOptional({
    description: 'Filter by specific SmartBin ID',
  })
  @IsOptional()
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  binId?: string;

  @ApiPropertyOptional({
    description: 'Filter by specific Gateway ID',
  })
  @IsOptional()
  @IsUUID('4', { message: 'gatewayId must be a valid UUID' })
  gatewayId?: string;

  @ApiPropertyOptional({
    description: 'Exclude gateway-related alerts from query results',
    example: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return undefined;
  })
  @IsBoolean()
  excludeGateways?: boolean;

  @ApiPropertyOptional({
    description:
      'Search by bin name, gateway name, location name, or alert message',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filter alerts triggered on or after this ISO date string',
    example: '2026-08-01T00:00:00Z',
  })
  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Filter alerts triggered on or before this ISO date string',
    example: '2026-08-31T23:59:59Z',
  })
  @IsOptional()
  @IsISO8601()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Field to sort records by',
    enum: AlertSortBy,
    default: AlertSortBy.TRIGGERED_AT,
  })
  @IsOptional()
  @IsEnum(AlertSortBy)
  sortBy?: AlertSortBy = AlertSortBy.TRIGGERED_AT;

  @ApiPropertyOptional({
    description: 'Sort direction',
    enum: SortOrder,
    default: SortOrder.DESC,
  })
  @IsOptional()
  @IsEnum(SortOrder)
  sortOrder?: SortOrder = SortOrder.DESC;

  @ApiPropertyOptional({
    description: 'Page number for pagination',
    default: 1,
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({
    description: 'Number of items per page',
    default: 20,
    minimum: 1,
    maximum: 100,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
