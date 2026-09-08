import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserService } from './users.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from './entities/user.entity';
import { RequestUserWithDistrict } from '../../common/utils/district-jurisdiction.util';

/**
 * General user profile & account management operations
 */
@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UserService) {}

  /**
   * Create new user account (Super Admin only)
   */
  @ApiOperation({ summary: 'Create a new user account (Super Admin only)' })
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async create(@Body() createUserDto: CreateUserDto) {
    return this.usersService.create(createUserDto);
  }

  /**
   * Get authenticated user profile
   */
  @ApiOperation({ summary: 'Get current authenticated user profile' })
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  async getProfile(@CurrentUser('userId') userId: string) {
    return this.usersService.getProfile(userId);
  }

  /**
   * Update user profile fields
   */
  @ApiOperation({ summary: 'Update profile information' })
  @Patch('profile')
  @UseGuards(JwtAuthGuard)
  async updateProfile(
    @CurrentUser('userId') userId: string,
    @Body() updateProfileDto: UpdateProfileDto,
  ) {
    return this.usersService.updateProfile(userId, updateProfileDto);
  }

  /**
   * Change account password
   */
  @ApiOperation({ summary: 'Change account password' })
  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @CurrentUser('userId') userId: string,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    return this.usersService.changePassword(userId, changePasswordDto);
  }

  /**
   * List all users (Super Admin or Sub-Admin scoped to district)
   */
  @ApiOperation({
    summary: 'List all users (Super Admin or Sub-Admin scoped to district)',
  })
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async findAll(@CurrentUser() currentUser?: RequestUserWithDistrict) {
    return this.usersService.findAll(currentUser);
  }

  /**
   * Get specific user by ID (Super Admin or Sub-Admin scoped to district)
   */
  @ApiOperation({
    summary:
      'Get specific user details by ID (Super Admin or Sub-Admin scoped to district)',
  })
  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.findOne(id, currentUser);
  }

  /**
   * Update specific user details (Super Admin or Sub-Admin within district)
   */
  @ApiOperation({
    summary:
      'Update specific user details (Super Admin or Sub-Admin within district)',
  })
  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async updateUser(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateUserDto: UpdateUserDto,
    @CurrentUser('userId') currentUserId: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.updateUser(
      id,
      updateUserDto,
      currentUserId,
      currentUser,
    );
  }

  /**
   * Delete specific user (Super Admin or Sub-Admin within district)
   */
  @ApiOperation({
    summary: 'Delete specific user (Super Admin or Sub-Admin within district)',
  })
  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async deleteUser(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser('userId') currentUserId: string,
    @CurrentUser() currentUser?: RequestUserWithDistrict,
  ) {
    return this.usersService.deleteUser(id, currentUserId, currentUser);
  }
}
