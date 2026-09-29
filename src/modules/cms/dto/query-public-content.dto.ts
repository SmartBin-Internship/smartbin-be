import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CmsPublishPage } from '../entities/cms-content.entity';
import { PublicLangQueryDto } from './public-lang-query.dto';

export class QueryPublicContentDto extends PublicLangQueryDto {
  @ApiProperty({
    description: 'Public page to load published content sections for',
    enum: CmsPublishPage,
    example: CmsPublishPage.ABOUT,
  })
  @IsEnum(CmsPublishPage)
  page!: CmsPublishPage;
}
