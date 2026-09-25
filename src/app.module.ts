import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { Alert } from './modules/alerts/entities/alert.entity';
import { BinStatus } from './modules/bins/entities/bin-status.entity';
import { SmartBin } from './modules/bins/entities/bin.entity';
import { SensorReading } from './modules/sensor-readings/entities/sensor-reading.entity';
import { User } from './modules/users/entities/user.entity';
import { BinsModule } from './modules/bins/bins.module';
import { CollectorsModule } from './modules/collectors/collectors.module';
import { CollectionLog } from './modules/collectors/entities/collection_log.entity';
import { MaintenanceRequestsModule } from './modules/maintenance-requests/maintenance-requests.module';
import { MaintenanceRequest } from './modules/maintenance-requests/entities/maintenance-request.entity';
import { GatewaysModule } from './modules/gateways/gateways.module';
import { Gateway } from './modules/gateways/entities/gateway.entity';
import { AlertsModule } from './modules/alerts/alerts.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { CmsModule } from './modules/cms/cms.module';
import { CmsContent } from './modules/cms/entities/cms-content.entity';
import { CmsFaq } from './modules/cms/entities/cms-faq.entity';
import { CmsProduct } from './modules/cms/entities/cms-product.entity';
import { PublicModule } from './modules/public/public.module';
import { ContactModule } from './modules/contact/contact.module';
import { MediaModule } from './modules/media/media.module';
import { ActivityLogsModule } from './modules/activity-logs/activity-logs.module';
import { ActivityLog } from './modules/activity-logs/entities/activity-log.entity';
import { SensorReadingsModule } from './modules/sensor-readings/sensor-readings.module';
import { SystemSettingsModule } from './modules/system-settings/system-settings.module';
import { SystemSetting } from './modules/system-settings/entities/system-setting.entity';
import { LoginAttempt } from './modules/system-settings/entities/login-attempt.entity';
import { WebsocketModule } from './modules/websocket/websocket.module';
import { UserLoginEvent } from './modules/users/entities/user-login-event.entity';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    AuthModule,
    UsersModule,
    DashboardModule,
    BinsModule,
    CollectorsModule,
    AlertsModule,
    MaintenanceRequestsModule,
    GatewaysModule,
    AnalyticsModule,
    CmsModule,
    PublicModule,
    ContactModule,
    MediaModule,
    ActivityLogsModule,
    SensorReadingsModule,
    SystemSettingsModule,
    WebsocketModule,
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
          BinStatus,
          SensorReading,
          Alert,
          CollectionLog,
          MaintenanceRequest,
          Gateway,
          CmsContent,
          CmsFaq,
          CmsProduct,
          ActivityLog,
          SystemSetting,
          LoginAttempt,
          UserLoginEvent,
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
