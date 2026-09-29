import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class BulkResolveAlertsDto {
  @ApiPropertyOptional({
    description: 'List of Alert UUIDs to resolve',
    example: ['d9b2d63d-a233-4123-8478-f033a3ef5611'],
  })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true, message: 'Each alertId must be a valid UUID' })
  alertIds?: string[];

  @ApiPropertyOptional({
    description: 'Resolve all active alerts associated with this bin ID',
    example: 'd9b2d63d-a233-4123-8478-f033a3ef5611',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  binId?: string;

  @ApiPropertyOptional({
    description: 'Resolve all active alerts associated with this gateway ID',
    example: 'd9b2d63d-a233-4123-8478-f033a3ef5611',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsUUID('4', { message: 'gatewayId must be a valid UUID' })
  gatewayId?: string;

  @ApiPropertyOptional({
    description: 'Optional resolution notes applied to resolved alerts',
    example: 'Cleared after general area sweep',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(1000)
  resolutionNotes?: string;
}
