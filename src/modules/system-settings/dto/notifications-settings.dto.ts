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

  @ApiPropertyOptional({
    description: 'Trigger alert and notification when a gateway goes offline',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  gatewayOfflineAlert?: boolean;

  @ApiPropertyOptional({
    description:
      'Trigger alert and notification when a gateway reconnects back online',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  gatewayOnlineAlert?: boolean;

  @ApiPropertyOptional({
    description: 'Notify Super Admin when gateway status alerts are triggered',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  notifySuperAdminGatewayAlerts?: boolean;

  @ApiPropertyOptional({
    description:
      'Notify Sub-Admin (district) when gateway status alerts are triggered in their jurisdiction',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  notifySubAdminGatewayAlerts?: boolean;
}
