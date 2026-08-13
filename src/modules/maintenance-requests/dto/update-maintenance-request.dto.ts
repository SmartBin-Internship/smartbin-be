import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import {
  MaintenanceIssueType,
  MaintenanceStatus,
} from '../entities/maintenance-request.entity';

export class UpdateMaintenanceRequestDto {
  @ApiProperty({
    description: 'Type of issue reported',
    enum: MaintenanceIssueType,
    required: false,
  })
  @IsOptional()
  @IsEnum(MaintenanceIssueType, { message: 'Invalid issue type' })
  issueType?: MaintenanceIssueType;

  @ApiProperty({
    description: 'Detailed description of the issue from owner',
    required: false,
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({
    description: 'Current status of the request',
    enum: MaintenanceStatus,
    required: false,
    example: MaintenanceStatus.IN_PROGRESS,
  })
  @IsOptional()
  @IsEnum(MaintenanceStatus, { message: 'Invalid maintenance status' })
  status?: MaintenanceStatus;
}
