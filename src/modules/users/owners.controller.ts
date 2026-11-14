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
import { UserService } from './users.service';
import type { OwnerDetailsResponse } from './users.service';
import { CreateOwnerDto } from './dto/create-owner.dto';
import { UpdateOwnerDto } from './dto/update-owner.dto';
import { ResetOwnerPasswordDto } from './dto/reset-owner-password.dto';
import { ToggleOwnerStatusDto } from './dto/toggle-owner-status.dto';
import { AssignBinsDto } from './dto/assign-bins.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUserWithDistrict } from '../../common/utils/district-jurisdiction.util';
import { UserRole } from './entities/user.entity';

/**
 * Owner account management operations (Super Admin only)
 */
@ApiTags('Owner Management')
@ApiBearerAuth('JWT-auth')
@Controller('owners')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OwnersController {
  constructor(private readonly usersService: UserService) {}

  /**
   * Register new owner account (Super Admin or Sub-Admin in district)
   */
  @ApiOperation({
    summary:
      '1. Register a new Owner account (Super Admin or Sub-Admin in district)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Post()
  async createOwner(
    @Body() createOwnerDto: CreateOwnerDto,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.createOwner(createOwnerDto, currentUser);
  }

  /**
   * List all owners with assigned SmartBin stats (Super Admin and Sub-Admin)
   */
  @ApiOperation({
    summary:
      '2. List all Owner accounts with filters (Super Admin and Sub-Admin)',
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
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Get()
  async findAllOwners(
    @Query('search') search?: string,
    @Query('isActive') isActive?: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ): Promise<OwnerDetailsResponse[]> {
    const activeFilter =
      isActive !== undefined ? isActive === 'true' : undefined;
    return this.usersService.findAllOwners(search, activeFilter, currentUser);
  }

  /**
   * Get specific Owner details by ID (Super Admin and Sub-Admin)
   */
  @ApiOperation({
    summary:
      '3. Get single Owner details and assigned SmartBins (Super Admin and Sub-Admin)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Get(':id')
  async findOwnerById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ): Promise<OwnerDetailsResponse> {
    return this.usersService.findOwnerById(id, currentUser);
  }

  /**
   * Update Owner details (Super Admin or Sub-Admin within district)
   */
  @ApiOperation({
    summary:
      '4. Update Owner details (Super Admin or Sub-Admin within district)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Patch(':id')
  async updateOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateOwnerDto: UpdateOwnerDto,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.updateOwner(id, updateOwnerDto, currentUser);
  }

  /**
   * Activate or deactivate Owner account (Super Admin or Sub-Admin within district)
   */
  @ApiOperation({
    summary:
      '5. Activate or deactivate Owner account (Super Admin or Sub-Admin within district)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Patch(':id/status')
  async toggleOwnerStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() toggleOwnerStatusDto: ToggleOwnerStatusDto,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.toggleOwnerStatus(
      id,
      toggleOwnerStatusDto,
      currentUser,
    );
  }

  /**
   * Reset Owner password (Super Admin only)
   */
  @ApiOperation({ summary: '6. Reset Owner password (Super Admin only)' })
  @Roles(UserRole.SUPER_ADMIN)
  @Post(':id/reset-password')
  async resetOwnerPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() resetOwnerPasswordDto: ResetOwnerPasswordDto,
  ) {
    return this.usersService.resetOwnerPassword(id, resetOwnerPasswordDto);
  }

  /**
   * Assign SmartBins to Owner (Super Admin and Sub-Admin)
   */
  @ApiOperation({
    summary:
      '7. Assign or reassign SmartBins to an Owner (Super Admin and Sub-Admin)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Post(':id/bins')
  async assignBinsToOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() assignBinsDto: AssignBinsDto,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.assignBinsToOwner(id, assignBinsDto, currentUser);
  }

  /**
   * Delete Owner account (Super Admin or Sub-Admin within district)
   */
  @ApiOperation({
    summary:
      '8. Delete Owner account (Super Admin or Sub-Admin within district)',
  })
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @Delete(':id')
  async deleteOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.deleteOwner(id, currentUser);
  }
}
