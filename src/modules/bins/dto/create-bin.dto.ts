import {
  IsString,
  IsUUID,
  IsOptional,
  IsNumber,
  IsInt,
  MaxLength,
  Min,
  Max,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  ValidateIf,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateBinDto {
  @ApiProperty({ description: 'Owner (User) UUID this bin belongs to' })
  @IsUUID()
  ownerId!: string;

  @ApiPropertyOptional({
    description: 'Gateway UUID this bin connects through',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsOptional()
  @IsUUID()
  gatewayId?: string;

  @ApiProperty({
    description: 'Hardware LoRaWAN EUI used for payload routing',
    maxLength: 100,
    example: '0004A30B001C2E4A',
  })
  @IsString()
  @IsNotEmpty({ message: 'Device EUI cannot be empty' })
  @MinLength(1)
  @MaxLength(100, { message: 'Device EUI cannot exceed 100 characters' })
  deviceEui!: string;

  @ApiProperty({
    description: 'Friendly label for the bin',
    maxLength: 150,
    example: 'Bin #101 - Floor 2',
  })
  @IsString()
  @IsNotEmpty({ message: 'Name cannot be empty' })
  @MinLength(1)
  @MaxLength(150, { message: 'Name cannot exceed 150 characters' })
  name!: string;

  @ApiPropertyOptional({
    description: 'Human-readable address/zone tag',
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Location name cannot exceed 255 characters' })
  locationName?: string;

  @ApiPropertyOptional({
    description:
      'Municipal district jurisdiction (e.g. Daun Penh, Chamkar Mon)',
    maxLength: 100,
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'District cannot exceed 100 characters' })
  district?: string;

  @ApiPropertyOptional({ description: 'Latitude coordinate for map view' })
  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional({ description: 'Longitude coordinate for map view' })
  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  longitude?: number;

  @ApiPropertyOptional({
    description: 'Height/depth calibration in cm',
    default: 100,
  })
  @ValidateIf((_, v) => v !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'Bin depth must be greater than 0' })
  @Max(9999.99, { message: 'Bin depth exceeds maximum allowed value' })
  binDepthCm?: number;

  @ApiPropertyOptional({
    description: 'Fill level % triggering a warning alert',
    default: 80,
  })
  @ValidateIf((_, v) => v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'Warning threshold must be greater than 0' })
  @Max(100, { message: 'Warning threshold cannot exceed 100' })
  warningThreshold?: number;

  @ApiPropertyOptional({
    description: 'Fill level % triggering a full alert',
    default: 90,
  })
  @ValidateIf((_, v) => v !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'Critical threshold must be greater than 0' })
  @Max(100, { message: 'Critical threshold cannot exceed 100' })
  criticalThreshold?: number;
}
