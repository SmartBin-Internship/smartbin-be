import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { AlertCategoryFilter, AlertStatusFilter } from './query-alerts.dto';
import {
  AlertType,
  AlertSeverity,
} from '../../../common/enums/alert-type.enum';

export enum ExportFormat {
  CSV = 'csv',
  JSON = 'json',
}

export class ExportAlertsDto {
  @ApiPropertyOptional({
    description: 'Export format (csv or json)',
    enum: ExportFormat,
    default: ExportFormat.CSV,
  })
  @IsOptional()
  @IsEnum(ExportFormat)
  format?: ExportFormat = ExportFormat.CSV;

  @ApiPropertyOptional({
    description: 'Filter by resolution status',
    enum: AlertStatusFilter,
  })
  @IsOptional()
  @IsEnum(AlertStatusFilter)
  status?: AlertStatusFilter;

  @ApiPropertyOptional({
    description: 'Filter by alert type',
    enum: AlertType,
  })
  @IsOptional()
  @IsEnum(AlertType)
  type?: AlertType;

  @ApiPropertyOptional({
    description: 'Filter by alert severity',
    enum: AlertSeverity,
  })
  @IsOptional()
  @IsEnum(AlertSeverity)
  severity?: AlertSeverity;

  @ApiPropertyOptional({
    description: 'Filter by functional category',
    enum: AlertCategoryFilter,
  })
  @IsOptional()
  @IsEnum(AlertCategoryFilter)
  category?: AlertCategoryFilter;

  @ApiPropertyOptional({
    description: 'Filter by SmartBin ID',
  })
  @IsOptional()
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  binId?: string;

  @ApiPropertyOptional({
    description: 'Search string across bin name, location, and message',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filter from start date (ISO8601)',
  })
  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Filter to end date (ISO8601)',
  })
  @IsOptional()
  @IsISO8601()
  endDate?: string;

  @ApiPropertyOptional({
    description:
      'Optional maximum records to export (omitted exports all matching records)',
    minimum: 1,
  })
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional({
    description: 'Optional records offset for chunked exports',
    minimum: 0,
  })
  @IsOptional()
  offset?: number;
}
