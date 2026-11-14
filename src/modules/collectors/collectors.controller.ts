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
import type { RequestUser } from './collectors.service';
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
   * Create new Collector account (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary:
      'Register a new Collector account (Super Admin or Sub-Admin in district)',
  })
  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async createCollector(
    @Body() dto: CreateCollectorDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.collectorsService.createCollector(dto, user);
  }

  /**
   * List all Collector accounts (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary:
      'List all Collector accounts with filters (Super Admin or Sub-Admin in district)',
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
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async findAllCollectors(
    @CurrentUser() user: RequestUser,
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
  ) {
    const activeFilter =
      isActive !== undefined ? isActive === 'true' : undefined;
    return this.collectorsService.findAllCollectors(search, activeFilter, user);
  }

  /**
   * Query collection logs (Scoped to authorized roles)
   */
  @ApiOperation({ summary: 'List collection logs with filters' })
  @Get('logs')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.COLLECTOR,
    UserRole.OWNER,
  )
  async findAllCollectionLogs(
    @CurrentUser() user: RequestUser,
    @Query() queryDto: QueryCollectionLogDto,
  ): Promise<CollectionLog[]> {
    if (user.role === UserRole.COLLECTOR) {
      queryDto.collectorId = user.userId;
    }
    if (user.role === UserRole.OWNER) {
      queryDto.ownerId = user.userId;
    }

    return await this.collectorsService.findAllCollectionLogs(queryDto, user);
  }

  /**
   * Log a bin collection event (Collector, or Admin on behalf of a Collector)
   */
  @ApiOperation({
    summary:
      'Log a bin collection event (Collector, or Admin on behalf of a Collector)',
  })
  @Post('logs')
  @UseGuards(RolesGuard)
  @Roles(UserRole.COLLECTOR, UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async createCollectionLog(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateCollectionLogDto,
  ) {
    return this.collectorsService.createCollectionLog(user, dto);
  }

  /**
   * Get specific Collector details (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary:
      'Get single Collector details (Super Admin or Sub-Admin in district)',
  })
  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async findCollectorById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.collectorsService.findCollectorById(id, user);
  }

  /**
   * Update Collector details (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary: 'Update Collector details (Super Admin or Sub-Admin in district)',
  })
  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async updateCollector(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCollectorDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.collectorsService.updateCollector(id, dto, user);
  }

  /**
   * Delete Collector account (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary: 'Delete Collector account (Super Admin or Sub-Admin in district)',
  })
  @Delete(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async deleteCollector(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.collectorsService.deleteCollector(id, user);
  }
}
