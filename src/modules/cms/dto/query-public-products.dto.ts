import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { CmsProductCapacity } from '../entities/cms-product.entity';
import { CmsLocale } from '../cms-locale';

export enum PublicProductSort {
  NEWEST = 'newest',
  OLDEST = 'oldest',
}

export class QueryPublicProductsDto {
  @ApiPropertyOptional({
    description: 'Requested public-site language',
    enum: CmsLocale,
  })
  @IsOptional()
  @IsEnum(CmsLocale)
  lang?: CmsLocale;

  @ApiPropertyOptional({
    description: 'Filter by product capacity',
    enum: CmsProductCapacity,
  })
  @IsOptional()
  @IsEnum(CmsProductCapacity)
  capacity?: CmsProductCapacity;

  @ApiPropertyOptional({
    description: 'Search by product name or tagline',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Sort direction by release date',
    enum: PublicProductSort,
    default: PublicProductSort.NEWEST,
  })
  @IsOptional()
  @IsEnum(PublicProductSort)
  sort?: PublicProductSort = PublicProductSort.NEWEST;
}
