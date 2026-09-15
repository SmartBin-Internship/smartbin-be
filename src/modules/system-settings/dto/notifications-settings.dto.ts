import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export enum AlertDigestFrequency {
  DAILY = 'daily',
  WEEKLY = 'weekly',
}

export class NotificationsSettingsDto {
  @ApiPropertyOptional({
    description: 'Master switch enabling/disabling system email dispatch',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  systemEmailNotifications?: boolean;

  @ApiPropertyOptional({
    description:
      'Send regular system health and alert digests to administrators',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  adminAlertDigest?: boolean;

  @ApiPropertyOptional({
    enum: AlertDigestFrequency,
    description: 'Interval frequency for system health digests',
    example: AlertDigestFrequency.DAILY,
  })
  @IsOptional()
  @IsEnum(AlertDigestFrequency)
  alertDigestFrequency?: AlertDigestFrequency;

  @ApiPropertyOptional({
    description: 'Send immediate notifications for critical system incidents',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  criticalAlertNotification?: boolean;

  @ApiPropertyOptional({
    description: 'Display name appearing on automated system notifications',
    example: 'SmartBin System',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  senderDisplayName?: string;
}
