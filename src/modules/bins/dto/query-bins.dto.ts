import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, IsUUID } from 'class-validator';
import { BinStatusEnum } from '../entities/bin-status.entity';

export class QueryBinsDto {
  @ApiPropertyOptional({
    description: 'Filter by bin name, location, or device EUI',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filter by owner ID (Super Admin only)',
  })
  @IsOptional()
  @IsUUID('4', { message: 'ownerId must be a valid UUID' })
  ownerId?: string;

  @ApiPropertyOptional({
    enum: BinStatusEnum,
    description:
      'Filter by bin status (available, warning, full, offline, maintenance)',
  })
  @IsOptional()
  @IsEnum(BinStatusEnum, {
    message:
      'status must be one of: available, warning, full, offline, maintenance',
  })
  status?: BinStatusEnum;

  @ApiPropertyOptional({
    description: 'Filter by district',
  })
  @IsOptional()
  @IsString()
  district?: string;
}
