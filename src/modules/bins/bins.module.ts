import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BinsController } from './bins.controller';
import { BinsService } from './bins.service';
import { SmartBin } from './entities/bin.entity';
import { BinStatus } from './entities/bin-status.entity';
import { User } from '../users/entities/user.entity'; // adjust path
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { WebsocketModule } from '../websocket/websocket.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([SmartBin, BinStatus, User, SensorReading, Alert]),
    WebsocketModule,
  ],
  controllers: [BinsController],
  providers: [BinsService],
  exports: [BinsService],
})
export class BinsModule {}
