import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CmsService } from '../cms/cms.service';
import { PublicService } from './public.service';
import { QueryPublicContentDto } from '../cms/dto/query-public-content.dto';
import { QueryPublicProductsDto } from '../cms/dto/query-public-products.dto';
import { QueryPublicFaqsDto } from '../cms/dto/query-public-faqs.dto';
import { PublicLangQueryDto } from '../cms/dto/public-lang-query.dto';

@ApiTags('Public')
@Controller('public')
export class PublicController {
  constructor(
    private readonly cmsService: CmsService,
    private readonly publicService: PublicService,
  ) {}

  @Get('products')
  @ApiOperation({ summary: 'List published products for the public website' })
  @ApiResponse({ status: 200, description: 'Published products' })
  getProducts(@Query() query: QueryPublicProductsDto) {
    return this.cmsService.findPublishedProducts(query);
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Get a single published product by ID' })
  @ApiResponse({ status: 200, description: 'Published product' })
  @ApiResponse({
    status: 404,
    description: 'Product not found or not published',
  })
  getProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PublicLangQueryDto,
  ) {
    return this.cmsService.findPublishedProduct(id, query.lang);
  }

  @Get('faqs')
  @ApiOperation({ summary: 'List published FAQs for the public website' })
  @ApiResponse({ status: 200, description: 'Published FAQs' })
  getFaqs(@Query() query: QueryPublicFaqsDto) {
    return this.cmsService.findPublishedFaqs(query);
  }

  @Get('content')
  @ApiOperation({
    summary: 'List published content sections for a public page',
  })
  @ApiResponse({ status: 200, description: 'Published content sections' })
  getContent(@Query() query: QueryPublicContentDto) {
    return this.cmsService.findPublishedContent(query.page, query.lang);
  }

  @Get('bins')
  @ApiOperation({
    summary: 'Public smart bin network — coordinates and derived status only',
  })
  @ApiResponse({ status: 200, description: 'Public bin list' })
  getBins() {
    return this.publicService.getBins();
  }

  // Takes no query parameters on purpose — see `PUBLIC_STATS_RANGE`.
  @Get('stats')
  @ApiOperation({
    summary:
      'Registered bin count and collected waste for the public website hero',
  })
  @ApiResponse({ status: 200, description: 'Public platform stats' })
  getStats() {
    return this.publicService.getStats();
  }
}
