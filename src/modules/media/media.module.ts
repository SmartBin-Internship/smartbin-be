import { Module } from '@nestjs/common';
import { MediaController } from './media.controller';
import { MinioService } from './minio.service';

@Module({
  controllers: [MediaController],
  providers: [MinioService],
  exports: [MinioService],
})
export class MediaModule {}
