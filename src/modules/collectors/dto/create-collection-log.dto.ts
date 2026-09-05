import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateCollectionLogDto {
  @ApiProperty({ description: 'The UUID of the smart bin' })
  @IsUUID('4', { message: 'binId must be a valid UUID' })
  @IsNotEmpty({ message: 'binId is required' })
  binId!: string;

  @ApiProperty({
    description: 'Fill percentage before collection (0 - 100)',
    example: 85.5,
  })
  @IsNotEmpty({ message: 'fillLevelBefore is required' })
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'fillLevelBefore must be a number with up to 2 decimal places' },
  )
  @Min(0, { message: 'fillLevelBefore cannot be negative' })
  @Max(100, { message: 'fillLevelBefore cannot exceed 100%' })
  fillLevelBefore!: number;

  @ApiProperty({
    description: 'Optional payment amount',
    required: false,
    example: 15.0,
  })
  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'paidAmount must be a number with up to 2 decimal places' },
  )
  @Min(0, { message: 'paidAmount cannot be negative' })
  @Max(999999.99, { message: 'paidAmount exceeds maximum supported limit' })
  paidAmount?: number;

  @ApiProperty({
    description: 'Idempotency Key to prevent duplicate submissions on retry',
    required: false,
  })
  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @ApiProperty({
    description: 'Optional notes about the collection',
    required: false,
  })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiProperty({
    description:
      'Collector user ID (required when logged by an administrator on behalf of a collector)',
    required: false,
    example: 'd3b07384-d113-4676-905e-a6ddf6048d07',
  })
  @IsOptional()
  @IsUUID('4', { message: 'collectorId must be a valid UUID' })
  collectorId?: string;
}
