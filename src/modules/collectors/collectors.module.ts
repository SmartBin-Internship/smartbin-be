import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus } from '../bins/entities/bin-status.entity';
import { Alert } from '../alerts/entities/alert.entity';
import { CollectionLog } from './entities/collection_log.entity';
import { CollectorsService } from './collectors.service';
import { CollectorsController } from './collectors.controller';
import { SystemSettingsModule } from '../system-settings/system-settings.module';
import { WebsocketModule } from '../websocket/websocket.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, SmartBin, BinStatus, Alert, CollectionLog]),
    SystemSettingsModule,
    WebsocketModule,
  ],
  controllers: [CollectorsController],
  providers: [CollectorsService],
  exports: [CollectorsService],
})
export class CollectorsModule {}
