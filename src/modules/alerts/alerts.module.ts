import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Alert } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { AlertsService } from './alerts.service';
import { AlertsController } from './alerts.controller';
import { MaintenanceRequest } from '../maintenance-requests/entities/maintenance-request.entity';

@Module({
  imports: [TypeOrmModule.forFeature([Alert, SmartBin, MaintenanceRequest])],
  controllers: [AlertsController],
  providers: [AlertsService],
  exports: [AlertsService],
})
export class AlertsModule {}
