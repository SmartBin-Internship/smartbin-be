import {
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { ActivityStatus } from '../enums/activity-action.enum';

export class CreateActivityLogDto {
  @IsOptional()
  @IsUUID('4')
  userId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  userName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  userEmail?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  userRole?: string | null;

  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  action!: string;

  @IsNotEmpty()
  @IsString()
  @MaxLength(100)
  resource!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  resourceId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string | null;

  @IsOptional()
  @IsString()
  details?: string | null;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, any> | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  ipAddress?: string | null;

  @IsOptional()
  @IsString()
  userAgent?: string | null;

  @IsOptional()
  @IsEnum(ActivityStatus)
  status?: ActivityStatus = ActivityStatus.SUCCESS;

  @IsOptional()
  @IsString()
  errorMessage?: string | null;
}
