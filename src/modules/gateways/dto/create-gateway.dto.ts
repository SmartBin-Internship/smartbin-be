import {
  IsString,
  IsNotEmpty,
  MaxLength,
  MinLength,
  IsOptional,
  IsLatitude,
  IsLongitude,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateGatewayDto {
  @ApiProperty({
    description: 'Hardware LoRaWAN Gateway EUI / MAC address identifier',
    maxLength: 100,
    example: 'AA555A0000000001',
  })
  @IsString()
  @IsNotEmpty({ message: 'Gateway EUI cannot be empty' })
  @MinLength(1)
  @MaxLength(100, { message: 'Gateway EUI cannot exceed 100 characters' })
  eui!: string;

  @ApiProperty({
    description: 'Friendly name or label for the gateway',
    maxLength: 150,
    example: 'Central Station Gateway 01',
  })
  @IsString()
  @IsNotEmpty({ message: 'Name cannot be empty' })
  @MinLength(1)
  @MaxLength(150, { message: 'Name cannot exceed 150 characters' })
  name!: string;

  @ApiPropertyOptional({
    description: 'Detailed description or notes about the gateway',
    example: 'Installed on the rooftop of Building A for North sector bins',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'Human-readable location or zone name',
    maxLength: 255,
    example: 'Building A, Rooftop Sector 1',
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

  @ApiPropertyOptional({
    description: 'Latitude coordinate for gateway deployment map',
    example: 10.762622,
  })
  @IsOptional()
  @Type(() => Number)
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional({
    description: 'Longitude coordinate for gateway deployment map',
    example: 106.660172,
  })
  @IsOptional()
  @Type(() => Number)
  @IsLongitude()
  longitude?: number;
}
