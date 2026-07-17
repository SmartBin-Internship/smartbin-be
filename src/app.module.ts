import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './modules/auth/auth.module';
import { Alert } from './modules/alerts/entities/alert.entity';
import { BinStatus } from './modules/bins/entities/bin-status.entity';
import { SmartBin } from './modules/bins/entities/bin.entity';
import { Page } from './modules/cms/entities/page.entity';
import { CollectionLog } from './modules/collection-history/entities/collection-history.entity';
import { Gateway } from './modules/gateways/entities/gateway.entity';
import { MaintenanceRequest } from './modules/maintenance/entities/maintenance-request.entity';
import { SensorReading } from './modules/sensor-readings/entities/sensor-reading.entity';
import { Station } from './modules/stations/entities/station.entity';
import { User } from './modules/users/entities/user.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    AuthModule,
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        host: config.get<string>('DB_HOST', 'localhost'),
        port: config.get<number>('DB_PORT', 5432),
        username: config.get<string>('DB_USERNAME', 'postgres'),
        password: config.get<string>('DB_PASSWORD', 'postgres'),
        database: config.get<string>('DB_DATABASE', 'app'),
        entities: [
          User,
          SmartBin,
          Station,
          Gateway,
          CollectionLog,
          Alert,
          BinStatus,
          SensorReading,
          MaintenanceRequest,
          Page,
        ],
        autoLoadEntities: false,
        synchronize: config.get<string>('DB_SYNCHRONIZE', 'false') === 'true',
      }),
    }),
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
