import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Alert } from './entities/alert.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { AlertsService } from './alerts.service';
import { AlertsController } from './alerts.controller';
import { MaintenanceRequest } from '../maintenance-requests/entities/maintenance-request.entity';
import { WebsocketModule } from '../websocket/websocket.module';
import { SystemSettingsModule } from '../system-settings/system-settings.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Alert, SmartBin, MaintenanceRequest, Gateway]),
    WebsocketModule,
    SystemSettingsModule,
  ],
  controllers: [AlertsController],
  providers: [AlertsService],
  exports: [AlertsService],
})
export class AlertsModule {}
