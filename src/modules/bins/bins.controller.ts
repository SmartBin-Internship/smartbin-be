import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  ParseUUIDPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
} from '@nestjs/swagger';
import { BinsService } from './bins.service';
import { CreateBinDto } from './dto/create-bin.dto';
import { UpdateBinDto } from './dto/update-bin.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Bins')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bins')
export class BinsController {
  constructor(private readonly binsService: BinsService) {}

  @Get()
  @Roles(UserRole.SUPER_ADMIN, UserRole.OWNER)
  @ApiOperation({
    summary:
      'List smart bins (Super Admin sees all, Owner sees only their own)',
  })
  @ApiResponse({ status: 200, description: 'List of smart bins' })
  findAll(
    @CurrentUser() user: { userId: string; email: string; role: UserRole },
  ) {
    return this.binsService.findAllForUser(user);
  }

  @Get(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.OWNER)
  @ApiOperation({ summary: 'Get a single smart bin by ID' })
  @ApiResponse({ status: 200, description: 'Smart bin details' })
  @ApiResponse({
    status: 404,
    description: 'Bin not found or not owned by this user',
  })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { userId: string; email: string; role: UserRole },
  ) {
    return this.binsService.findOneForUser(id, user);
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Register a new smart bin (Super Admin only)' })
  @ApiResponse({ status: 201, description: 'Bin created successfully' })
  @ApiResponse({
    status: 409,
    description: 'A bin with this device_eui already exists',
  })
  create(@Body() dto: CreateBinDto) {
    return this.binsService.create(dto);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update a smart bin (Super Admin only)' })
  @ApiResponse({ status: 200, description: 'Bin updated successfully' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBinDto) {
    return this.binsService.update(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Soft-delete a smart bin (Super Admin only)' })
  @ApiResponse({ status: 204, description: 'Bin soft-deleted successfully' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.binsService.remove(id);
  }
}
