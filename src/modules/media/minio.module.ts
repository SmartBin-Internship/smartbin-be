import { Module } from '@nestjs/common';
import { MinioService } from './minio.service';

/**
 * Split out from MediaModule so CmsModule can depend on MinioService (to
 * check a referenced media key still exists before saving content — see
 * CmsService.assertReferencedMediaKeysExist) without a circular module
 * dependency: MediaModule already imports CmsModule for CmsService.
 */
@Module({
  providers: [MinioService],
  exports: [MinioService],
})
export class MinioModule {}
