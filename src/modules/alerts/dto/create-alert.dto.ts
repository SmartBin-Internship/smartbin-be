import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  AlertType,
  AlertSeverity,
} from '../../../common/enums/alert-type.enum';

/** Alert types allowed for public POST /alerts */
export const MANUAL_ALERT_TYPES = [
  AlertType.BIN_WARNING,
  AlertType.BIN_FULL,
  AlertType.BIN_OFFLINE,
  AlertType.BATTERY_LOW,
  AlertType.SENSOR_FAULT,
  AlertType.DAMAGE_REPORTED,
] as const;

export type ManualAlertType = (typeof MANUAL_ALERT_TYPES)[number];

export class CreateAlertDto {
  @ApiProperty({
    description: 'Target SmartBin UUID',
    example: 'd9b2d63d-a233-4123-8478-f033a3ef5611',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  @IsNotEmpty()
  binId!: string;

  @ApiProperty({
    description:
      'Type of alert/incident (manual types only — maintenance types are system-generated)',
    enum: MANUAL_ALERT_TYPES,
    example: AlertType.DAMAGE_REPORTED,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEnum(MANUAL_ALERT_TYPES, {
    message:
      'type must be one of: bin_warning, bin_full, bin_offline, battery_low, sensor_fault, damage_reported',
  })
  @IsNotEmpty()
  type!: ManualAlertType;

  @ApiPropertyOptional({
    description: 'Alert severity (optional, auto-derived if omitted)',
    enum: AlertSeverity,
    example: AlertSeverity.HIGH,
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEnum(AlertSeverity, {
    message: 'severity must be one of: low, medium, high, critical',
  })
  severity?: AlertSeverity;

  @ApiProperty({
    description: 'Incident report message or description',
    example: 'Bin door lock damaged due to heavy vandalism',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MinLength(3)
  @MaxLength(500)
  message!: string;
}
