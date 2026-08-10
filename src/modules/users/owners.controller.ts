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
import { UserService, OwnerDetailsResponse } from './users.service';
import { CreateOwnerDto } from './dto/create-owner.dto';
import { UpdateOwnerDto } from './dto/update-owner.dto';
import { ResetOwnerPasswordDto } from './dto/reset-owner-password.dto';
import { ToggleOwnerStatusDto } from './dto/toggle-owner-status.dto';
import { AssignBinsDto } from './dto/assign-bins.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { UserRole } from './entities/user.entity';

/**
 * Owner account management operations (Super Admin only)
 */
@ApiTags('Owner Management')
@ApiBearerAuth('JWT-auth')
@Controller('owners')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class OwnersController {
  constructor(private readonly usersService: UserService) {}

  /**
   * Register new owner account (Super Admin only)
   */
  @ApiOperation({
    summary: '1. Register a new Owner account (Super Admin only)',
  })
  @Post()
  async createOwner(@Body() createOwnerDto: CreateOwnerDto) {
    return this.usersService.createOwner(createOwnerDto);
  }

  /**
   * List all owners with assigned SmartBin stats (Super Admin only)
   */
  @ApiOperation({
    summary: '2. List all Owner accounts with filters (Super Admin only)',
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
  async findAllOwners(
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
  ): Promise<OwnerDetailsResponse[]> {
    const activeFilter =
      isActive !== undefined ? isActive === 'true' : undefined;
    return this.usersService.findAllOwners(search, activeFilter);
  }

  /**
   * Get specific Owner details by ID (Super Admin only)
   */
  @ApiOperation({
    summary:
      '3. Get single Owner details and assigned SmartBins (Super Admin only)',
  })
  @Get(':id')
  async findOwnerById(
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<OwnerDetailsResponse> {
    return this.usersService.findOwnerById(id);
  }

  /**
   * Update Owner details (Super Admin only)
   */
  @ApiOperation({ summary: '4. Update Owner details (Super Admin only)' })
  @Patch(':id')
  async updateOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateOwnerDto: UpdateOwnerDto,
  ) {
    return this.usersService.updateOwner(id, updateOwnerDto);
  }

  /**
   * Activate or deactivate Owner account (Super Admin only)
   */
  @ApiOperation({
    summary: '5. Activate or deactivate Owner account (Super Admin only)',
  })
  @Patch(':id/status')
  async toggleOwnerStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() toggleOwnerStatusDto: ToggleOwnerStatusDto,
  ) {
    return this.usersService.toggleOwnerStatus(id, toggleOwnerStatusDto);
  }

  /**
   * Reset Owner password (Super Admin only)
   */
  @ApiOperation({ summary: '6. Reset Owner password (Super Admin only)' })
  @Post(':id/reset-password')
  async resetOwnerPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() resetOwnerPasswordDto: ResetOwnerPasswordDto,
  ) {
    return this.usersService.resetOwnerPassword(id, resetOwnerPasswordDto);
  }

  /**
   * Assign SmartBins to Owner (Super Admin only)
   */
  @ApiOperation({
    summary: '7. Assign or reassign SmartBins to an Owner (Super Admin only)',
  })
  @Post(':id/bins')
  async assignBinsToOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() assignBinsDto: AssignBinsDto,
  ) {
    return this.usersService.assignBinsToOwner(id, assignBinsDto);
  }

  /**
   * Delete Owner account (Super Admin only)
   */
  @ApiOperation({ summary: '8. Delete Owner account (Super Admin only)' })
  @Delete(':id')
  async deleteOwner(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.deleteOwner(id);
  }
}
