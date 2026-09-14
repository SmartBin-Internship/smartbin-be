import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class QueryBinReadingsDto {
  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200 })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === '' || value === null || value === undefined) return 50;
    const n = Number(value);
    return Number.isFinite(n) ? n : 50;
  })
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 50;
}
