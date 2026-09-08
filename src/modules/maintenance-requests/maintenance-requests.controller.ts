import {
  Body,
  Controller,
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
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { MaintenanceRequestsService } from './maintenance-requests.service';
import { CreateMaintenanceRequestDto } from './dto/create-maintenance-request.dto';
import { UpdateMaintenanceRequestDto } from './dto/update-maintenance-request.dto';
import { QueryMaintenanceRequestDto } from './dto/query-maintenance-request.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Maintenance Requests')
@ApiBearerAuth('JWT-auth')
@Controller('maintenance-requests')
@UseGuards(JwtAuthGuard)
export class MaintenanceRequestsController {
  constructor(
    private readonly maintenanceService: MaintenanceRequestsService,
  ) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(UserRole.OWNER)
  @ApiOperation({ summary: 'Submit a new maintenance request (Owner only)' })
  @ApiResponse({ status: 201, description: 'Request created successfully' })
  @ApiResponse({ status: 403, description: 'Not your bin' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateMaintenanceRequestDto,
  ) {
    return this.maintenanceService.create(userId, dto);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.OWNER,
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
  )
  @ApiOperation({
    summary:
      'List maintenance requests (Owner, Super Admin, Sub-Admin, Technician)',
  })
  @ApiResponse({ status: 200, description: 'List of maintenance requests' })
  findAll(
    @Query() query: QueryMaintenanceRequestDto,
    @CurrentUser()
    user: { userId: string; role: UserRole; district?: string | null },
  ) {
    return this.maintenanceService.findAll(query, user);
  }

  @Get(':id')
  @UseGuards(RolesGuard)
  @Roles(
    UserRole.OWNER,
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
  )
  @ApiOperation({ summary: 'Get a single maintenance request by ID' })
  @ApiParam({ name: 'id', description: 'Maintenance request UUID' })
  @ApiResponse({ status: 200, description: 'Maintenance request found' })
  @ApiResponse({ status: 400, description: 'Malformed ID' })
  @ApiResponse({ status: 403, description: 'Forbidden — not your bin' })
  @ApiResponse({ status: 404, description: 'Not found' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser()
    user: { userId: string; role: UserRole; district?: string | null },
  ) {
    return this.maintenanceService.findOne(id, user);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN, UserRole.TECHNICIAN)
  @ApiOperation({
    summary:
      'Update request status/details (Super Admin, Sub-Admin in district, Technician)',
  })
  @ApiParam({ name: 'id', description: 'Maintenance request UUID' })
  @ApiResponse({ status: 200, description: 'Updated successfully' })
  @ApiResponse({
    status: 400,
    description: 'Malformed ID or invalid status transition',
  })
  @ApiResponse({ status: 404, description: 'Not found' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateMaintenanceRequestDto,
    @CurrentUser()
    user: { userId: string; role: UserRole; district?: string | null },
  ) {
    return this.maintenanceService.update(id, dto, user);
  }
}
