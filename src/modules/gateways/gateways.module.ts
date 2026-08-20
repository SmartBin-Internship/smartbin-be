import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Gateway } from './entities/gateway.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { GatewaysService } from './gateways.service';
import { GatewaysController } from './gateways.controller';

@Module({
  imports: [TypeOrmModule.forFeature([Gateway, SmartBin])], // what goes here
  providers: [GatewaysService], // what lives here
  exports: [GatewaysService], // what other lives here
  controllers: [GatewaysController],
})
export class GatewaysModule {}
