import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class MaintenanceSettingsDto {
  @ApiPropertyOptional({
    description: 'System maintenance mode state toggle',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  isMaintenanceMode?: boolean;

  @ApiPropertyOptional({
    description: 'User-facing banner message displayed during maintenance',
    example:
      'The SmartBin platform is currently undergoing scheduled maintenance. Please check back shortly.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  maintenanceMessage?: string;

  @ApiPropertyOptional({
    description:
      'Optional estimated maintenance completion timestamp (ISO 8601)',
    example: '2026-09-12T16:00:00.000Z',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_obj, val) => val !== null && val !== undefined)
  @IsDateString()
  estimatedEndTime?: string | null;
}
