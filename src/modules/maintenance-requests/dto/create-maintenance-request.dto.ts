import { ApiProperty } from '@nestjs/swagger';
import {
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { MaintenanceIssueType } from '../entities/maintenance-request.entity';

export class CreateMaintenanceRequestDto {
  @ApiProperty({
    description: 'UUID of the bin requiring maintenance',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  @IsNotEmpty({ message: 'binId is required' })
  binId!: string;

  @ApiProperty({
    description: 'Type of issue reported',
    enum: MaintenanceIssueType,
    example: MaintenanceIssueType.BATTERY,
  })
  @IsEnum(MaintenanceIssueType, { message: 'Invalid issue type' })
  @IsNotEmpty({ message: 'issueType is required' })
  issueType!: MaintenanceIssueType;

  @ApiProperty({
    description: 'Detailed description of the issue from owner',
    required: false,
    example: 'Battery level draining rapidly within 2 hours',
  })
  @IsOptional()
  @IsString()
  description?: string;
}
