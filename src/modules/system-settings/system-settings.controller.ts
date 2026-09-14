import {
  Controller,
  Get,
  Patch,
  Param,
  Body,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
} from '@nestjs/swagger';
import { SystemSettingsService } from './system-settings.service';
import { SettingCategory } from './enums/setting-category.enum';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { AuditLog } from '../activity-logs/decorators/audit-log.decorator';
import { AuditLogInterceptor } from '../activity-logs/interceptors/audit-log.interceptor';
import {
  ActivityAction,
  ActivityResource,
} from '../activity-logs/enums/activity-action.enum';

interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
}

@ApiTags('System Settings')
@Controller('settings')
export class SystemSettingsController {
  constructor(private readonly settingsService: SystemSettingsService) {}

  @Get('public/maintenance')
  @Public()
  @ApiOperation({
    summary: 'Public maintenance status (No authentication required)',
    description:
      'Returns current maintenance mode state, user message, and estimated completion time for client applications.',
  })
  @ApiResponse({
    status: 200,
    description: 'Public maintenance information',
  })
  getPublicMaintenance() {
    return this.settingsService.getPublicMaintenance();
  }

  @Get()
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @ApiOperation({
    summary: 'Get all system settings (Super Admin and Sub-Admin)',
    description:
      'Retrieves runtime platform settings grouped by category (authentication, notifications, api, maintenance). Sub-Admins have read-only access.',
  })
  @ApiResponse({
    status: 200,
    description: 'All system settings grouped by category',
  })
  @ApiResponse({
    status: 403,
    description:
      'Forbidden: Super Administrator or Sub-Administrator access required',
  })
  getAllSettings() {
    return this.settingsService.getAllSettings();
  }

  @Get(':category')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @ApiOperation({
    summary: 'Get settings for a specific category (Super Admin and Sub-Admin)',
    description:
      'Retrieves runtime settings for a specific category. Sub-Admins have read-only access.',
  })
  @ApiParam({
    name: 'category',
    enum: SettingCategory,
    description: 'Setting category name',
  })
  @ApiResponse({
    status: 200,
    description: 'Category settings with metadata',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid category specified',
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden: Super Administrator access required',
  })
  getCategory(@Param('category') category: string) {
    return this.settingsService.getCategory(category);
  }

  @Patch(':category')
  @ApiBearerAuth('JWT-auth')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.SUPER_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.SYSTEM,
    action: ActivityAction.UPDATE,
    details: 'Updated platform system settings',
    extractResourceId: (req: unknown) =>
      (req as { params?: { category?: string } })?.params?.category,
  })
  @ApiOperation({
    summary: 'Partially update settings for a category (Super Admin only)',
    description:
      'Updates only the fields provided in the body, leaving unspecified category settings untouched.',
  })
  @ApiParam({
    name: 'category',
    enum: SettingCategory,
    description: 'Setting category name',
  })
  @ApiBody({
    description: 'Partial category settings payload',
    schema: {
      type: 'object',
      additionalProperties: true,
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Updated category settings',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid category or payload validation failed',
  })
  @ApiResponse({
    status: 403,
    description: 'Forbidden: Super Administrator access required',
  })
  updateCategory(
    @Param('category') category: string,
    @Body() payload: Record<string, unknown>,
    @CurrentUser() user?: RequestUser,
  ) {
    return this.settingsService.updateCategory(category, payload, user?.userId);
  }
}
