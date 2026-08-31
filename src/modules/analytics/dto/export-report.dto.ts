import { IsEnum, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AnalyticsFilterDto } from './analytics-filter.dto';

export enum ExportFormat {
  CSV = 'csv',
  PDF = 'pdf',
}

export class ExportReportDto extends AnalyticsFilterDto {
  @ApiPropertyOptional({
    enum: ExportFormat,
    default: ExportFormat.CSV,
    description: 'Export file format (csv or pdf)',
  })
  @IsOptional()
  @IsEnum(ExportFormat)
  format?: ExportFormat = ExportFormat.CSV;
}
