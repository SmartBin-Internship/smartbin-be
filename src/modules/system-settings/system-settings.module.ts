import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemSetting } from './entities/system-setting.entity';
import { LoginAttempt } from './entities/login-attempt.entity';
import { SystemSettingsService } from './system-settings.service';
import { SystemSettingsController } from './system-settings.controller';
import { MaintenanceGuard } from './guards/maintenance.guard';
import { ActivityLogsModule } from '../activity-logs/activity-logs.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([SystemSetting, LoginAttempt]),
    ActivityLogsModule,
  ],
  controllers: [SystemSettingsController],
  providers: [
    SystemSettingsService,
    MaintenanceGuard,
    {
      provide: APP_GUARD,
      useClass: MaintenanceGuard,
    },
  ],
  exports: [SystemSettingsService, MaintenanceGuard],
})
export class SystemSettingsModule {}
