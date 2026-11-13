import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import {
  CmsContentStatus,
  CmsContentType,
  CmsPublishPage,
} from '../entities/cms-content.entity';
import { IsStringRecord } from './is-string-record.validator';
import {
  CONTENT_TRANSLATION_SCHEMA,
  IsCmsTranslations,
} from './is-cms-translations.validator';
import type { CmsContentTranslation, CmsTranslations } from '../cms-locale';

export class CreateCmsContentDto {
  @ApiProperty({ enum: CmsContentType })
  @IsEnum(CmsContentType)
  type!: CmsContentType;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @MaxLength(255)
  title!: string;

  @ApiProperty({ enum: CmsPublishPage })
  @IsEnum(CmsPublishPage)
  page!: CmsPublishPage;

  @ApiProperty({
    maxLength: 255,
    description: 'Stable section key within the page (e.g. "hero", "cta")',
  })
  @IsString()
  @MaxLength(255)
  section!: string;

  @ApiProperty({ maxLength: 255 })
  @IsString()
  @MaxLength(255)
  heading!: string;

  @ApiProperty()
  @IsString()
  body!: string;

  // Non-nullable column (default `draft`): omitting it is fine, but an explicit
  // `null` must 400 rather than reach Postgres — so skip validation only when
  // undefined, not on null the way `@IsOptional()` would.
  @ApiPropertyOptional({
    enum: CmsContentStatus,
    default: CmsContentStatus.DRAFT,
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(CmsContentStatus)
  status?: CmsContentStatus;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  image?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  imageUrl?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  buttonLabel?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  buttonUrl?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 date string' })
  @IsOptional()
  @IsISO8601()
  publishDate?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 date string' })
  @IsOptional()
  @IsISO8601()
  startDate?: string;

  @ApiPropertyOptional({ description: 'ISO 8601 date string' })
  @IsOptional()
  @IsISO8601()
  endDate?: string;

  @ApiPropertyOptional({
    description:
      'Arbitrary per-field map for the admin page-section editor (e.g. { eyebrow, title, slides })',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsStringRecord()
  fields?: Record<string, string>;

  // Non-nullable column (default `{}`): omit to leave as-is, `{}` to clear.
  @ApiPropertyOptional({
    description:
      'Khmer/Chinese overlays of heading, body, buttonLabel and text `fields`. English stays in the fields above; a missing translation falls back to it.',
    type: 'object',
    additionalProperties: true,
    example: { km: { heading: 'ចំណងជើង', fields: { title: 'ចំណងជើង' } } },
  })
  @ValidateIf((_, value) => value !== undefined)
  @IsCmsTranslations(CONTENT_TRANSLATION_SCHEMA)
  translations?: CmsTranslations<CmsContentTranslation>;
}
