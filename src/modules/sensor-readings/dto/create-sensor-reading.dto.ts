import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreateSensorReadingDto {
  @ApiProperty({ example: 'd9b2d63d-a233-4123-8478-f033a3ef5611' })
  @IsUUID('4')
  binId!: string;

  @ApiProperty({ example: 75, minimum: 0, maximum: 100 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  fillLevelPct!: number;

  @ApiPropertyOptional({ example: 80, minimum: 0, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  batteryPct?: number;

  @ApiPropertyOptional({ example: -95, minimum: -150, maximum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-150)
  @Max(0)
  rssi?: number;

  @ApiPropertyOptional({ example: 7.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  snr?: number;
}
