import { Module } from '@nestjs/common';
import { CmsModule } from '../cms/cms.module';
import { MediaController } from './media.controller';
import { MinioModule } from './minio.module';

@Module({
  // CmsModule: so MediaController can check product/content usage of a
  // media key before deleting it — see CmsService.isMediaKeyReferenced.
  // MinioModule: CmsModule also needs MinioService (to validate a content
  // write's referenced media keys still exist), so the client lives in its
  // own module rather than being declared here, which would make the two
  // modules import each other.
  imports: [CmsModule, MinioModule],
  controllers: [MediaController],
  exports: [MinioModule],
})
export class MediaModule {}
