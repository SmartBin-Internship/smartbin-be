import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { SensorReadingsService } from './sensor-readings.service';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CreateSensorReadingDto } from './dto/create-sensor-reading.dto';
import { QuerySensorReadingsDto } from './dto/query-sensor-readings.dto';
import { QueryBinReadingsDto } from './dto/query-bin-readings.dto';
import type { RequestUser } from '../bins/bins.service';
import { UserRole } from '../users/entities/user.entity';

@ApiTags('Sensor Readings')
@ApiBearerAuth('JWT-auth')
@Controller('sensor-readings')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  UserRole.SUPER_ADMIN,
  UserRole.SUB_ADMIN,
  UserRole.TECHNICIAN,
  UserRole.OWNER,
)
export class SensorReadingsController {
  constructor(private readonly sensorReadingsService: SensorReadingsService) {}

  @Get()
  @ApiOperation({
    summary: 'List sensor readings (history)',
    description:
      'Paginated history. Owner = own bins; Sub-Admin = district; no Collector access.',
  })
  @ApiResponse({ status: 200, description: 'Paginated sensor readings' })
  findAll(
    @Query() query: QuerySensorReadingsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.sensorReadingsService.findAll(query, user);
  }

  @Get('bin/:binId')
  @ApiOperation({ summary: 'Latest readings for one bin' })
  findByBin(
    @Param('binId', ParseUUIDPipe) binId: string,
    @Query() query: QueryBinReadingsDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.sensorReadingsService.findByBin(binId, user, query.limit ?? 50);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one sensor reading by id' })
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: RequestUser,
  ) {
    return this.sensorReadingsService.findOne(id, user);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a sensor reading (simulator / manual test)',
    description:
      'Same roles as bins simulator. Writes history + status + capacity alerts.',
  })
  create(
    @Body() dto: CreateSensorReadingDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.sensorReadingsService.create(dto, user);
  }
}
