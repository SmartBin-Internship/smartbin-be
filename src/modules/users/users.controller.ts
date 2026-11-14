import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { diskStorage } from 'multer';
import { existsSync, mkdirSync } from 'fs';
import { extname, join } from 'path';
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
import type { RequestUserWithDistrict } from '../../common/utils/district-jurisdiction.util';

const avatarUploadDir = join(process.cwd(), 'uploads', 'avatars');

function ensureAvatarDir() {
  if (!existsSync(avatarUploadDir)) {
    mkdirSync(avatarUploadDir, { recursive: true });
  }
}

/**
 * General user profile & account management operations
 */
@ApiTags('Users')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UserService) {}

  @ApiOperation({ summary: 'Create a new user account (Super Admin only)' })
  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  async create(@Body() createUserDto: CreateUserDto) {
    return this.usersService.create(createUserDto);
  }

  @ApiOperation({ summary: 'Get current authenticated user profile' })
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  async getProfile(@CurrentUser('userId') userId: string) {
    return this.usersService.getProfile(userId);
  }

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
   * Upload avatar from local computer
   * POST /users/profile/avatar  (multipart field name: file)
   */
  @ApiOperation({ summary: 'Upload profile avatar image' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @Post('profile/avatar')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          ensureAvatarDir();
          cb(null, avatarUploadDir);
        },
        filename: (req, file, cb) => {
          const userId =
            (req as { user?: { userId?: string } }).user?.userId ?? 'user';
          const ext = extname(file.originalname).toLowerCase() || '.jpg';
          const safeExt = ['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(
            ext,
          )
            ? ext
            : '.jpg';
          cb(null, `${userId}-${Date.now()}${safeExt}`);
        },
      }),
      limits: { fileSize: 2 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        const ok = [
          'image/jpeg',
          'image/png',
          'image/webp',
          'image/gif',
        ].includes(file.mimetype);
        if (!ok) {
          return cb(
            new BadRequestException(
              'Only JPEG, PNG, WebP, or GIF images are allowed',
            ),
            false,
          );
        }
        cb(null, true);
      },
    }),
  )
  async uploadAvatar(
    @CurrentUser('userId') userId: string,
    @UploadedFile() file: Express.Multer.File,
  ) {
    return this.usersService.uploadAvatar(userId, file);
  }

  @ApiOperation({ summary: 'Change account password' })
  @Patch('change-password')
  @UseGuards(JwtAuthGuard)
  async changePassword(
    @CurrentUser('userId') userId: string,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    return this.usersService.changePassword(userId, changePasswordDto);
  }

  @ApiOperation({ summary: 'Recent login history for the current user' })
  @Get('me/login-history')
  @UseGuards(JwtAuthGuard)
  async getMyLoginHistory(
    @CurrentUser('userId') userId: string,
    @Query('limit') limit?: string,
  ) {
    return this.usersService.getMyLoginHistory(
      userId,
      limit ? Number(limit) : 20,
    );
  }

  @ApiOperation({
    summary: 'List all users (Super Admin or Sub-Admin scoped to district)',
  })
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  async findAll(@CurrentUser() currentUser?: RequestUserWithDistrict) {
    return this.usersService.findAll(currentUser);
  }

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
