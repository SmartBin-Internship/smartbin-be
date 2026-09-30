import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus } from '../bins/entities/bin-status.entity';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketModule } from '../websocket/websocket.module';
import { AlertsModule } from '../alerts/alerts.module';
import { IotController } from './iot.controller';
import { IotService } from './iot.service';
import { ChirpstackBridgeService } from './chirpstack-bridge.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SmartBin,
      BinStatus,
      SensorReading,
      Alert,
      Gateway,
    ]),
    WebsocketModule,
    AlertsModule,
  ],
  controllers: [IotController],
  providers: [IotService, ChirpstackBridgeService],
  exports: [IotService, ChirpstackBridgeService],
})
export class IotModule {}
