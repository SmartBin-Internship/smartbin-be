import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  UseGuards,
  UseInterceptors,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { BinsService } from './bins.service';
import type { RequestUser } from './bins.service';
import { CreateBinDto } from './dto/create-bin.dto';
import { UpdateBinDto } from './dto/update-bin.dto';
import { UpdateBinStatusDto } from './dto/update-bin-status.dto';
import { AssignOwnerBinDto } from './dto/assign-owner-bin.dto';
import { QueryBinsDto } from './dto/query-bins.dto';
import { BinStatusEnum } from './entities/bin-status.entity';
import { SmartBin } from './entities/bin.entity';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { SimulateSensorDto } from './dto/simulate-sensor.dto';
import { AuditLog } from '../activity-logs/decorators/audit-log.decorator';
import { AuditLogInterceptor } from '../activity-logs/interceptors/audit-log.interceptor';
import {
  ActivityAction,
  ActivityResource,
} from '../activity-logs/enums/activity-action.enum';

@ApiTags('Bins')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bins')
export class BinsController {
  constructor(private readonly binsService: BinsService) {}

  @Get('stats')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({
    summary:
      'Get smart bin summary statistics (Total, Available, Warning, Full, Offline, Maintenance)',
  })
  @ApiQuery({
    name: 'district',
    required: false,
    description: 'Filter stats by district name',
  })
  @ApiResponse({ status: 200, description: 'Summary statistics of smart bins' })
  getStats(
    @CurrentUser() user: RequestUser,
    @Query('district') district?: string,
  ) {
    return this.binsService.getStatsForUser(user, district);
  }

  @Get()
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({
    summary:
      'List smart bins with optional search, ownerId, and status filters',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Filter by bin name, location, or device EUI',
  })
  @ApiQuery({
    name: 'ownerId',
    required: false,
    description: 'Filter by owner ID (Super Admin only)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: BinStatusEnum,
    description:
      'Filter by bin status (available, warning, full, offline, maintenance)',
  })
  @ApiQuery({
    name: 'district',
    required: false,
    description: 'Filter by district name',
  })
  @ApiResponse({ status: 200, description: 'List of smart bins' })
  findAll(@CurrentUser() user: RequestUser, @Query() query: QueryBinsDto) {
    return this.binsService.findAllForUser(user, query);
  }

  @Get(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({ summary: 'Get a single smart bin by ID' })
  @ApiResponse({ status: 200, description: 'Smart bin details' })
  @ApiResponse({
    status: 404,
    description: 'Bin not found or not owned by this user',
  })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.binsService.findOneForUser(id, user);
  }

  @Post('simulator/sensor-reading')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({
    summary:
      'Simulate an incoming sensor reading for a bin (testing without hardware). Owners may only simulate readings for bins they own; the simulator cannot override an administratively-set MAINTENANCE or OFFLINE state.',
  })
  @ApiResponse({
    status: 200,
    description: 'Simulated reading applied, bin returned',
  })
  @ApiResponse({
    status: 400,
    description:
      'Bin is currently MAINTENANCE or OFFLINE and cannot be simulated',
  })
  @ApiResponse({
    status: 404,
    description: 'Bin not found or not owned by this user',
  })
  async simulateSensorReading(
    @Body() dto: SimulateSensorDto,
    @CurrentUser() user: RequestUser,
  ): Promise<SmartBin> {
    return this.binsService.simulateSensorReading(
      dto.binId,
      user,
      dto.fillLevelPct,
      dto.batteryPct,
      dto.rssi,
      dto.snr,
    );
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.BINS,
    action: ActivityAction.CREATE,
    details: 'Registered a new smart bin',
  })
  @ApiOperation({
    summary: 'Register a new smart bin (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 201, description: 'Bin created successfully' })
  @ApiResponse({
    status: 409,
    description: 'A bin with this device_eui already exists',
  })
  create(@Body() dto: CreateBinDto, @CurrentUser() user: RequestUser) {
    return this.binsService.create(dto, user);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.BINS,
    action: ActivityAction.UPDATE,
    details: 'Updated smart bin configuration',
  })
  @ApiOperation({
    summary: 'Update a smart bin (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 200, description: 'Bin updated successfully' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBinDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.binsService.update(id, dto, user);
  }

  @Patch(':id/status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.BINS,
    action: ActivityAction.STATUS_CHANGE,
    details: 'Changed smart bin operating status',
  })
  @ApiOperation({
    summary:
      'Enable, disable (offline), or set maintenance mode on a smart bin (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 200, description: 'Bin status updated successfully' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBinStatusDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.binsService.updateStatus(id, dto.status, user);
  }

  @Post(':id/assign')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.BINS,
    action: ActivityAction.ASSIGN,
    details: 'Assigned smart bin to owner',
  })
  @ApiOperation({
    summary:
      'Assign or reassign a smart bin to an Owner (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 200, description: 'Bin reassigned successfully' })
  @ApiResponse({ status: 404, description: 'Bin or Owner not found' })
  assignOwner(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignOwnerBinDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.binsService.assignOwner(id, dto.ownerId, user);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.BINS,
    action: ActivityAction.DELETE,
    details: 'Soft-deleted a smart bin',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Soft-delete a smart bin (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 204, description: 'Bin soft-deleted successfully' })
  @ApiResponse({ status: 404, description: 'Bin not found' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.binsService.remove(id, user);
  }
}
