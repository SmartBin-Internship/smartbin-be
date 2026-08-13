import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MaintenanceRequestsController } from './maintenance-requests.controller';
import { MaintenanceRequestsService } from './maintenance-requests.service';
import { MaintenanceRequest } from './entities/maintenance-request.entity';
import { SmartBin } from '../bins/entities/bin.entity';

@Module({
  imports: [TypeOrmModule.forFeature([MaintenanceRequest, SmartBin])],
  controllers: [MaintenanceRequestsController],
  providers: [MaintenanceRequestsService],
  exports: [MaintenanceRequestsService],
})
export class MaintenanceRequestsModule {}
