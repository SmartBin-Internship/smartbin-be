import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import {
  MaintenanceIssueType,
  MaintenanceStatus,
} from '../entities/maintenance-request.entity';

export class QueryMaintenanceRequestDto {
  @ApiProperty({ description: 'Filter by bin ID', required: false })
  @IsOptional()
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  binId?: string;

  @ApiProperty({ description: 'Filter by owner/reporter ID', required: false })
  @IsOptional()
  @IsUUID('4', { message: 'reportedBy must be a valid UUID' })
  reportedBy?: string;

  @ApiProperty({
    description: 'Filter by issue type',
    enum: MaintenanceIssueType,
    required: false,
  })
  @IsOptional()
  @IsEnum(MaintenanceIssueType)
  issueType?: MaintenanceIssueType;

  @ApiProperty({
    description: 'Filter by status',
    enum: MaintenanceStatus,
    required: false,
  })
  @IsOptional()
  @IsEnum(MaintenanceStatus)
  status?: MaintenanceStatus;
}
