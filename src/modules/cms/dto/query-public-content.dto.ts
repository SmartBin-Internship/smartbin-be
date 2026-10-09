import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CmsPublishPage } from '../entities/cms-content.entity';
import { CmsLocale } from '../cms-locale';

export class QueryPublicContentDto {
  @ApiPropertyOptional({
    description: 'Requested public-site language',
    enum: CmsLocale,
  })
  @IsOptional()
  @IsEnum(CmsLocale)
  lang?: CmsLocale;

  @ApiProperty({
    description: 'Public page to load published content sections for',
    enum: CmsPublishPage,
    example: CmsPublishPage.ABOUT,
  })
  @IsEnum(CmsPublishPage)
  page!: CmsPublishPage;
}
