import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CmsFaqCategory, CmsFaqStatus } from '../entities/cms-faq.entity';

export class CreateCmsFaqDto {
  // `order` and `status` back non-nullable columns (defaults 0 / `draft`).
  // Omitting them is fine, but an explicit `null` must be rejected with a 400
  // rather than reaching Postgres — hence `@ValidateIf` (skip only when
  // undefined) instead of `@IsOptional()` (which also skips on null).
  @ApiPropertyOptional({ default: 0, minimum: 0 })
  @ValidateIf((_, value) => value !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(0)
  order?: number;

  @ApiProperty({ maxLength: 500 })
  @IsString()
  @MaxLength(500)
  question!: string;

  @ApiProperty()
  @IsString()
  answer!: string;

  @ApiProperty({ enum: CmsFaqCategory })
  @IsEnum(CmsFaqCategory)
  category!: CmsFaqCategory;

  @ApiPropertyOptional({ enum: CmsFaqStatus, default: CmsFaqStatus.DRAFT })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CmsFaqStatus)
  status?: CmsFaqStatus;
}
