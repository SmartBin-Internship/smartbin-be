import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ResolveAlertDto {
  @ApiPropertyOptional({
    description: 'Optional resolution notes or actions taken',
    example: 'Sensor cleaned and recalibrated by field technician',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(1000)
  resolutionNotes?: string;
}
