import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  IsDateString,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export enum DateRange {
  TWENTY_FOUR_HOURS = '24h',
  SEVEN_DAYS = '7d',
  THIRTY_DAYS = '30d',
  NINETY_DAYS = '90d',
  ONE_YEAR = '1y',
  CUSTOM = 'custom',
}

export class AnalyticsFilterDto {
  @ApiPropertyOptional({
    enum: DateRange,
    default: DateRange.SEVEN_DAYS,
    description:
      'Time window for analytics calculation (e.g. 24h, 7d, 30d, 90d, 1y, custom)',
  })
  @IsOptional()
  @IsEnum(DateRange)
  range?: DateRange = DateRange.SEVEN_DAYS;

  @ApiPropertyOptional({
    description: 'Custom start date (ISO 8601 string or YYYY-MM-DD)',
    example: '2026-08-01T00:00:00Z',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    description: 'Custom end date (ISO 8601 string or YYYY-MM-DD)',
    example: '2026-08-28T23:59:59Z',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Filter by specific district or location name',
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  district?: string;

  @ApiPropertyOptional({
    description: 'Filter by specific owner UUID',
    example: 'b7c8449c-f9e4-4fa9-8be7-59a8c1fae732',
  })
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({
    description: 'Filter by specific gateway UUID',
    example: 'd1c8449c-f9e4-4fa9-8be7-59a8c1fae745',
  })
  @IsOptional()
  @IsUUID()
  gatewayId?: string;
}
