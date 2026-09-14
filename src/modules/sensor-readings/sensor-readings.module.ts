import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SensorReading } from './entities/sensor-reading.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { SensorReadingsService } from './sensor-readings.service';
import { SensorReadingsController } from './sensor-readings.controller';
import { BinsModule } from '../bins/bins.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([SensorReading, SmartBin]),
    BinsModule, // needs exports: [BinsService]
  ],
  controllers: [SensorReadingsController],
  providers: [SensorReadingsService],
  exports: [SensorReadingsService],
})
export class SensorReadingsModule {}
