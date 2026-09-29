import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CmsLocale } from '../cms-locale';

/**
 * `?lang=` for the public CMS routes. Any field without a translation in the
 * requested language — and every field when `lang` is omitted or `en` — comes
 * back in English.
 */
export class PublicLangQueryDto {
  @ApiPropertyOptional({
    description: 'Language to return the copy in; falls back to English',
    enum: CmsLocale,
    default: CmsLocale.EN,
  })
  @IsOptional()
  @IsEnum(CmsLocale)
  lang?: CmsLocale;
}
