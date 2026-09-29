import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Gateway } from './entities/gateway.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { GatewaysService } from './gateways.service';
import { GatewaysController } from './gateways.controller';
import { AlertsModule } from '../alerts/alerts.module';
import { WebsocketModule } from '../websocket/websocket.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Gateway, SmartBin]),
    AlertsModule,
    WebsocketModule,
  ],
  providers: [GatewaysService],
  exports: [GatewaysService],
  controllers: [GatewaysController],
})
export class GatewaysModule {}
