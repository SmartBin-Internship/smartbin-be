import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CmsFaqType } from '../entities/cms-faq.entity';

export class QueryPublicFaqsDto {
  @ApiPropertyOptional({
    description: 'Filter by question type',
    enum: CmsFaqType,
  })
  @IsOptional()
  @IsEnum(CmsFaqType)
  type?: CmsFaqType;
}
