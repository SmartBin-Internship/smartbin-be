import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CmsFaqCategory } from '../entities/cms-faq.entity';

export class QueryPublicFaqsDto {
  @ApiPropertyOptional({
    description: 'Filter by FAQ category',
    enum: CmsFaqCategory,
  })
  @IsOptional()
  @IsEnum(CmsFaqCategory)
  category?: CmsFaqCategory;
}
