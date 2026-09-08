import { ApiProperty } from '@nestjs/swagger';
import { IsEnum } from 'class-validator';
import { CmsPublishPage } from '../entities/cms-content.entity';

export class QueryPublicContentDto {
  @ApiProperty({
    description: 'Public page to load published content sections for',
    enum: CmsPublishPage,
    example: CmsPublishPage.ABOUT,
  })
  @IsEnum(CmsPublishPage)
  page!: CmsPublishPage;
}
