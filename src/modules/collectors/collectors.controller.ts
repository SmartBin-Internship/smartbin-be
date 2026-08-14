import {
  Body,
  Controller,
  Delete,
  Get,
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
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CollectorsService } from './collectors.service';
import { CreateCollectorDto } from './dto/create-collector.dto';
import { UpdateCollectorDto } from './dto/update-collector.dto';
import { CreateCollectionLogDto } from './dto/create-collection-log.dto';
import { QueryCollectionLogDto } from './dto/query-collection-log.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { CollectionLog } from './entities/collection_log.entity';

@ApiTags('Collectors')
@ApiBearerAuth('JWT-auth')
@Controller('collectors')
@UseGuards(JwtAuthGuard)
export class CollectorsController {
  constructor(private readonly collectorsService: CollectorsService) {}

  /**
   * Create new Collector account (Super Admin only)
   */
  @ApiOperation({
    summary: 'Register a new Collector account (Super Admin only)',
  })
  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async createCollector(@Body() dto: CreateCollectorDto) {
    return this.collectorsService.createCollector(dto);
  }

  /**
   * List all Collector accounts (Super Admin only)
   */
  @ApiOperation({
    summary: 'List all Collector accounts with filters (Super Admin only)',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Filter by name, email, or phone',
  })
  @ApiQuery({
    name: 'isActive',
    required: false,
    type: Boolean,
    description: 'Filter by active status',
  })
  @Get()
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async findAllCollectors(
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
  ) {
    const activeFilter =
      isActive !== undefined ? isActive === 'true' : undefined;
    return this.collectorsService.findAllCollectors(search, activeFilter);
  }

  /**
   * Query collection logs (Scoped to authorized roles)
   */
  @ApiOperation({ summary: 'List collection logs with filters' })
  @Get('logs')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.COLLECTOR, UserRole.OWNER)
  async findAllCollectionLogs(
    @CurrentUser('userId') userId: string,
    @CurrentUser('role') role: UserRole,
    @Query() queryDto: QueryCollectionLogDto,
  ): Promise<CollectionLog[]> {
    if (role === UserRole.COLLECTOR) {
      queryDto.collectorId = userId;
    }
    if (role === UserRole.OWNER) {
      queryDto.ownerId = userId;
    }

    return await this.collectorsService.findAllCollectionLogs(queryDto);
  }

  /**
   * Log a bin collection event (Collector or Super Admin)
   */
  @ApiOperation({
    summary: 'Log a bin collection event (Collector or Super Admin)',
  })
  @Post('logs')
  @UseGuards(RolesGuard)
  @Roles(UserRole.COLLECTOR, UserRole.SUPER_ADMIN)
  async createCollectionLog(
    @CurrentUser('userId') collectorId: string,
    @Body() dto: CreateCollectionLogDto,
  ) {
    return this.collectorsService.createCollectionLog(collectorId, dto);
  }

  /**
   * Get specific Collector details (Super Admin only)
   */
  @ApiOperation({ summary: 'Get single Collector details (Super Admin only)' })
  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async findCollectorById(@Param('id', ParseUUIDPipe) id: string) {
    return this.collectorsService.findCollectorById(id);
  }

  /**
   * Update Collector details (Super Admin only)
   */
  @ApiOperation({ summary: 'Update Collector details (Super Admin only)' })
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async updateCollector(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCollectorDto,
  ) {
    return this.collectorsService.updateCollector(id, dto);
  }

  /**
   * Delete Collector account (Super Admin only)
   */
  @ApiOperation({ summary: 'Delete Collector account (Super Admin only)' })
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async deleteCollector(@Param('id', ParseUUIDPipe) id: string) {
    return this.collectorsService.deleteCollector(id);
  }
}
