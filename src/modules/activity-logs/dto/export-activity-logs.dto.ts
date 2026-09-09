import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { QueryActivityLogsDto } from './query-activity-logs.dto';

export enum ExportFormat {
  CSV = 'csv',
  JSON = 'json',
}

export class ExportActivityLogsDto extends QueryActivityLogsDto {
  @ApiPropertyOptional({
    description: 'Export format (csv or json)',
    enum: ExportFormat,
    default: ExportFormat.CSV,
  })
  @IsOptional()
  @IsEnum(ExportFormat)
  format?: ExportFormat = ExportFormat.CSV;
}
