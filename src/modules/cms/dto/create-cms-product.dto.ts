import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  CmsProductCapacity,
  CmsProductStatus,
} from '../entities/cms-product.entity';
import {
  IsCmsTranslations,
  PRODUCT_TRANSLATION_SCHEMA,
} from './is-cms-translations.validator';
import type { CmsProductTranslation, CmsTranslations } from '../cms-locale';

export class CmsProductSpecificationDto {
  @ApiProperty()
  @IsString()
  id!: string;

  @ApiProperty()
  @IsString()
  label!: string;

  @ApiProperty()
  @IsString()
  value!: string;
}

export class CreateCmsProductDto {
  @ApiProperty({ maxLength: 255 })
  @IsString()
  @MaxLength(255)
  name!: string;

  @ApiProperty({ enum: CmsProductCapacity })
  @IsEnum(CmsProductCapacity)
  capacity!: CmsProductCapacity;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @MaxLength(255)
  tagline!: string;

  @ApiProperty()
  @IsString()
  description!: string;

  @ApiPropertyOptional({ maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  price?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  badge?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 date string' })
  @IsOptional()
  @IsISO8601()
  releaseDate?: string;

  // These arrays back non-nullable `jsonb` columns (default `[]`). Omitting them
  // is fine, but an explicit `null` must be rejected with a 400 rather than
  // reaching Postgres — hence `@ValidateIf` (skip only when undefined) instead
  // of `@IsOptional()` (which also skips on null).
  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  features?: string[];

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  benefits?: string[];

  @ApiPropertyOptional({ type: [CmsProductSpecificationDto] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CmsProductSpecificationDto)
  specifications?: CmsProductSpecificationDto[];

  @ApiPropertyOptional({ type: [String] })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @IsString({ each: true })
  applications?: string[];

  @ApiPropertyOptional({
    enum: CmsProductStatus,
    default: CmsProductStatus.DRAFT,
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CmsProductStatus)
  status?: CmsProductStatus;

  @ApiPropertyOptional({
    description:
      'Khmer/Chinese overlays of name, tagline, description, badge, the text lists, and specifications (matched by `id`). A missing translation falls back to English.',
    type: 'object',
    additionalProperties: true,
    example: {
      km: {
        name: 'SmartBin Pro',
        specifications: [{ id: 'power', label: 'ថាមពល' }],
      },
    },
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsCmsTranslations(PRODUCT_TRANSLATION_SCHEMA)
  translations?: CmsTranslations<CmsProductTranslation>;
}
