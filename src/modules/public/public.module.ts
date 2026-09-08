import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsModule } from '../cms/cms.module';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus } from '../bins/entities/bin-status.entity';
import { PublicController } from './public.controller';
import { PublicService } from './public.service';

@Module({
  imports: [CmsModule, TypeOrmModule.forFeature([SmartBin, BinStatus])],
  controllers: [PublicController],
  providers: [PublicService],
})
export class PublicModule {}
