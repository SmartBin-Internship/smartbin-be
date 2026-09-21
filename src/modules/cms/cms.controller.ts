import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CmsService } from './cms.service';
import { CreateCmsContentDto } from './dto/create-cms-content.dto';
import { UpdateCmsContentDto } from './dto/update-cms-content.dto';
import { BatchUpdateCmsContentDto } from './dto/batch-update-cms-content.dto';
import { DeleteCmsRecordDto } from './dto/delete-cms-record.dto';
import { CreateCmsProductDto } from './dto/create-cms-product.dto';
import { UpdateCmsProductDto } from './dto/update-cms-product.dto';
import { CreateCmsFaqDto } from './dto/create-cms-faq.dto';
import { UpdateCmsFaqDto } from './dto/update-cms-faq.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('CMS')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
@Controller('cms')
export class CmsController {
  constructor(private readonly cmsService: CmsService) {}

  // ------------------------------------------------------------------ content
  @Get('contents')
  @ApiOperation({ summary: 'List all page content (Super Admin only)' })
  @ApiResponse({ status: 200, description: 'List of content records' })
  listContent() {
    return this.cmsService.listContent();
  }

  @Get('contents/:id')
  @ApiOperation({ summary: 'Get a single content record (Super Admin only)' })
  getContent(@Param('id', ParseUUIDPipe) id: string) {
    return this.cmsService.getContent(id);
  }

  @Post('contents')
  @ApiOperation({ summary: 'Create a content record (Super Admin only)' })
  @ApiResponse({ status: 201, description: 'Content created' })
  createContent(@Body() dto: CreateCmsContentDto) {
    return this.cmsService.createContent(dto);
  }

  // Declared before `contents/:id` so the literal path wins the match — that
  // route's `ParseUUIDPipe` would otherwise reject "batch" as a malformed id.
  @Patch('contents/batch')
  @ApiOperation({
    summary:
      'Atomically create and update several content records in one transaction (Super Admin only)',
  })
  @ApiResponse({
    status: 409,
    description:
      'At least one record was updated by another user — nothing was changed',
  })
  batchUpdateContent(@Body() dto: BatchUpdateCmsContentDto) {
    return this.cmsService.batchUpdateContent(dto);
  }

  @Patch('contents/:id')
  @ApiOperation({ summary: 'Update a content record (Super Admin only)' })
  @ApiResponse({
    status: 409,
    description: 'The record was updated by another user since it was loaded',
  })
  updateContent(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCmsContentDto,
  ) {
    return this.cmsService.updateContent(id, dto);
  }

  @Delete('contents/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a content record (Super Admin only)' })
  @ApiResponse({ status: 204, description: 'Content deleted' })
  @ApiResponse({
    status: 409,
    description:
      'The record was updated by another user since it was loaded — nothing was deleted',
  })
  removeContent(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteCmsRecordDto,
  ) {
    return this.cmsService.removeContent(id, query.version);
  }

  // ----------------------------------------------------------------- products
  @Get('products')
  @ApiOperation({ summary: 'List all products (Super Admin only)' })
  listProducts() {
    return this.cmsService.listProducts();
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Get a single product (Super Admin only)' })
  getProduct(@Param('id', ParseUUIDPipe) id: string) {
    return this.cmsService.getProduct(id);
  }

  @Post('products')
  @ApiOperation({ summary: 'Create a product (Super Admin only)' })
  @ApiResponse({ status: 201, description: 'Product created' })
  createProduct(@Body() dto: CreateCmsProductDto) {
    return this.cmsService.createProduct(dto);
  }

  @Patch('products/:id')
  @ApiOperation({ summary: 'Update a product (Super Admin only)' })
  updateProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCmsProductDto,
  ) {
    return this.cmsService.updateProduct(id, dto);
  }

  @Delete('products/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a product (Super Admin only)' })
  @ApiResponse({ status: 204, description: 'Product deleted' })
  @ApiResponse({
    status: 409,
    description:
      'The product was updated by another user since it was loaded, or is still featured by CMS content — nothing was deleted',
  })
  removeProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteCmsRecordDto,
  ) {
    return this.cmsService.removeProduct(id, query.version);
  }

  // --------------------------------------------------------------------- faqs
  @Get('faqs')
  @ApiOperation({ summary: 'List all FAQs (Super Admin only)' })
  listFaqs() {
    return this.cmsService.listFaqs();
  }

  @Get('faqs/:id')
  @ApiOperation({ summary: 'Get a single FAQ (Super Admin only)' })
  getFaq(@Param('id', ParseUUIDPipe) id: string) {
    return this.cmsService.getFaq(id);
  }

  @Post('faqs')
  @ApiOperation({ summary: 'Create a FAQ (Super Admin only)' })
  @ApiResponse({ status: 201, description: 'FAQ created' })
  createFaq(@Body() dto: CreateCmsFaqDto) {
    return this.cmsService.createFaq(dto);
  }

  @Patch('faqs/:id')
  @ApiOperation({ summary: 'Update a FAQ (Super Admin only)' })
  @ApiResponse({
    status: 409,
    description:
      'The FAQ was updated by another user since it was loaded — nothing was written',
  })
  updateFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCmsFaqDto,
  ) {
    return this.cmsService.updateFaq(id, dto);
  }

  @Delete('faqs/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a FAQ (Super Admin only)' })
  @ApiResponse({ status: 204, description: 'FAQ deleted' })
  @ApiResponse({
    status: 409,
    description:
      'The FAQ was updated by another user since it was loaded, or is still featured by CMS content — nothing was deleted',
  })
  removeFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteCmsRecordDto,
  ) {
    return this.cmsService.removeFaq(id, query.version);
  }
}
