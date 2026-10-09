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
import { CmsFaqStatus, CmsFaqType } from '../entities/cms-faq.entity';
import {
  FAQ_TRANSLATION_SCHEMA,
  IsCmsTranslations,
} from './is-cms-translations.validator';
import type { CmsFaqTranslation, CmsTranslations } from '../cms-locale';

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

  @ApiProperty({ enum: CmsFaqType })
  @IsEnum(CmsFaqType)
  type!: CmsFaqType;

  @ApiPropertyOptional({ enum: CmsFaqStatus, default: CmsFaqStatus.DRAFT })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CmsFaqStatus)
  status?: CmsFaqStatus;

  @ApiPropertyOptional({
    description:
      'Khmer/Chinese overlays of question and answer. A missing translation falls back to English.',
    type: 'object',
    additionalProperties: true,
    example: { km: { question: 'តើ Smart Bin ជាអ្វី?' } },
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsCmsTranslations(FAQ_TRANSLATION_SCHEMA)
  translations?: CmsTranslations<CmsFaqTranslation>;
}
