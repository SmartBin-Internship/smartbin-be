import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsService } from './analytics.service';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import { BinStatus } from '../bins/entities/bin-status.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { CollectionLog } from '../collectors/entities/collection_log.entity';
import { User } from '../users/entities/user.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SensorReading,
      BinStatus,
      SmartBin,
      Gateway,
      Alert,
      CollectionLog,
      User,
    ]),
  ],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
