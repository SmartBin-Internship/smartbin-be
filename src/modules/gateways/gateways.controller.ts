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
  BadRequestException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiQuery,
  ApiParam,
  ApiSecurity,
  ApiHeader,
} from '@nestjs/swagger';
import { GatewaysService } from './gateways.service';
import type { RequestUser } from './gateways.service';
import { CreateGatewayDto } from './dto/create-gateway.dto';
import { UpdateGatewayDto } from './dto/update-gateway.dto';
import { QueryGatewaysDto } from './dto/query-gateways.dto';
import { AssignBinsToGatewayDto } from './dto/assign-bins.dto';
import { GatewayHeartbeatDto } from './dto/gateway-heartbeat.dto';
import { UpdateGatewayStatusDto } from './dto/update-gateway-status.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { ApiKeyGuard } from '../../common/guards/api-key.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { BypassMaintenance } from '../../common/decorators/bypass-maintenance.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { UserRole } from '../users/entities/user.entity';
import { AuditLog } from '../activity-logs/decorators/audit-log.decorator';
import { AuditLogInterceptor } from '../activity-logs/interceptors/audit-log.interceptor';
import {
  ActivityAction,
  ActivityResource,
} from '../activity-logs/enums/activity-action.enum';

@ApiTags('Gateways')
@ApiBearerAuth('JWT-auth') // means that the client must provide a JWT token in the Authorization header, e.g., Authorization: Bearer <token>
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('gateways')
export class GatewaysController {
  constructor(private readonly gatewaysService: GatewaysService) {}

  @Post()
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.CREATE,
    details: 'Registered a new network gateway',
  })
  @ApiOperation({
    summary: 'Register a new Gateway (Super Admin or Sub-Admin in district)',
  })
  @ApiResponse({ status: 201, description: 'Gateway registered successfully' })
  @ApiResponse({
    status: 409,
    description: 'A gateway with this EUI already exists',
  })
  create(@Body() dto: CreateGatewayDto, @CurrentUser() user: RequestUser) {
    return this.gatewaysService.create(dto, user);
  }

  @Get('stats')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({
    summary:
      'Get gateway summary statistics (Total, Online, Offline, Total Connected Bins)',
  })
  @ApiQuery({
    name: 'district',
    required: false,
    description: 'Filter stats by municipal district',
  })
  @ApiResponse({
    status: 200,
    description: 'Summary statistics of network gateways',
  })
  getStats(
    @CurrentUser() user: RequestUser,
    @Query('district') district?: string,
  ) {
    return this.gatewaysService.getStats(user, district);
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
      'List all gateways with optional search, district, and online/offline status filter',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Search by gateway name, EUI, or location name',
  })
  @ApiQuery({
    name: 'district',
    required: false,
    description: 'Filter gateways by municipal district',
  })
  @ApiQuery({
    name: 'isOnline',
    required: false,
    type: Boolean,
    description: 'Filter by online status (true/false)',
  })
  @ApiResponse({ status: 200, description: 'List of gateways' })
  findAll(@CurrentUser() user: RequestUser, @Query() query: QueryGatewaysDto) {
    return this.gatewaysService.findAll(query, user);
  }

  @Get(':id')
  @Roles(
    UserRole.SUPER_ADMIN,
    UserRole.SUB_ADMIN,
    UserRole.TECHNICIAN,
    UserRole.OWNER,
  )
  @ApiOperation({
    summary: 'Get gateway details with connected SmartBins by Gateway ID',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiResponse({
    status: 200,
    description: 'Gateway details with connected bins',
  })
  @ApiResponse({
    status: 404,
    description: 'Gateway not found or no bins owned by this user',
  })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.findOne(id, user);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.UPDATE,
    details: 'Updated network gateway configuration',
  })
  @ApiOperation({
    summary: 'Update gateway details (Super Admin or Sub-Admin in district)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiResponse({ status: 200, description: 'Gateway updated successfully' })
  @ApiResponse({ status: 404, description: 'Gateway not found' })
  @ApiResponse({
    status: 409,
    description: 'New EUI conflicts with another gateway',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGatewayDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.update(id, dto, user);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.DELETE,
    details: 'Soft-deleted a network gateway',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary:
      'Soft-delete a gateway and unassign connected bins (Super Admin or Sub-Admin in district)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiResponse({ status: 204, description: 'Gateway deleted successfully' })
  @ApiResponse({ status: 404, description: 'Gateway not found' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.remove(id, user);
  }

  @Post(':id/bins')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.ASSIGN,
    details: 'Assigned smart bins to gateway',
  })
  @ApiOperation({
    summary:
      'Assign one or more SmartBins to a Gateway (Super Admin or Sub-Admin in district)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiResponse({
    status: 200,
    description: 'SmartBins successfully assigned to gateway',
  })
  @ApiResponse({ status: 404, description: 'Gateway or Bins not found' })
  assignBins(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignBinsToGatewayDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.assignBins(id, dto.binIds, user);
  }

  @Delete(':id/bins/:binId')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.UNASSIGN,
    details: 'Unassigned smart bin from gateway',
  })
  @ApiOperation({
    summary:
      'Unassign a SmartBin from a Gateway (Super Admin or Sub-Admin in district)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiParam({ name: 'binId', description: 'SmartBin UUID' })
  @ApiResponse({
    status: 200,
    description: 'SmartBin successfully unassigned from gateway',
  })
  @ApiResponse({
    status: 400,
    description: 'Bin is not assigned to this gateway',
  })
  @ApiResponse({ status: 404, description: 'Gateway or Bin not found' })
  unassignBin(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('binId', ParseUUIDPipe) binId: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.unassignBin(id, binId, user);
  }

  @Post('heartbeat')
  @Public()
  @BypassMaintenance()
  @UseGuards(ApiKeyGuard)
  @ApiOperation({
    summary:
      'Record heartbeat by gateway EUI or payload (Machine authentication via x-api-key)',
  })
  @ApiSecurity('Api-Key')
  @ApiHeader({
    name: 'x-api-key',
    description: 'Machine API Key for IoT / Gateway authentication',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Heartbeat recorded successfully' })
  @ApiResponse({
    status: 400,
    description: 'Missing or invalid gateway EUI',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid machine API key',
  })
  @ApiResponse({ status: 404, description: 'Gateway not found' })
  heartbeatGeneral(@Body() dto: GatewayHeartbeatDto) {
    if (!dto?.eui || !dto.eui.trim()) {
      throw new BadRequestException('Gateway EUI is required');
    }
    return this.gatewaysService.recordHeartbeat(dto.eui.trim(), dto, 'eui');
  }

  @Post(':id/heartbeat')
  @Public()
  @BypassMaintenance()
  @UseGuards(ApiKeyGuard)
  @ApiOperation({
    summary:
      'Record heartbeat signal for a Gateway by ID (Machine authentication via x-api-key)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiSecurity('Api-Key')
  @ApiHeader({
    name: 'x-api-key',
    description: 'Machine API Key for IoT / Gateway authentication',
    required: true,
  })
  @ApiResponse({ status: 200, description: 'Heartbeat recorded successfully' })
  @ApiResponse({
    status: 400,
    description: 'Conflicting gateway EUI provided in payload',
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid machine API key',
  })
  @ApiResponse({ status: 404, description: 'Gateway not found' })
  heartbeat(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto?: GatewayHeartbeatDto,
  ) {
    return this.gatewaysService.recordHeartbeat(id, dto, 'id');
  }

  @Patch(':id/status')
  @Roles(UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN)
  @UseInterceptors(AuditLogInterceptor)
  @AuditLog({
    resource: ActivityResource.GATEWAYS,
    action: ActivityAction.STATUS_CHANGE,
    details: 'Toggled network gateway operating status',
  })
  @ApiOperation({
    summary:
      'Manually toggle gateway online/offline status (Super Admin or Sub-Admin in district)',
  })
  @ApiParam({ name: 'id', description: 'Gateway UUID' })
  @ApiResponse({
    status: 200,
    description: 'Gateway status updated successfully',
  })
  @ApiResponse({ status: 404, description: 'Gateway not found' })
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGatewayStatusDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.gatewaysService.updateStatus(id, dto.isOnline, user);
  }
}
