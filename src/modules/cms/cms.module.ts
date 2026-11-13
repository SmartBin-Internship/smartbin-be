import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsContent } from './entities/cms-content.entity';
import { CmsFaq } from './entities/cms-faq.entity';
import { CmsProduct } from './entities/cms-product.entity';
import { CmsService } from './cms.service';
import { CmsController } from './cms.controller';
import { CmsTranslatorService } from './cms-translator.service';
import { MinioModule } from '../media/minio.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([CmsContent, CmsProduct, CmsFaq]),
    // Lets CmsService confirm a content write's referenced media keys still
    // exist in the bucket — see assertReferencedMediaKeysExist.
    MinioModule,
  ],
  controllers: [CmsController],
  providers: [CmsService, CmsTranslatorService],
  exports: [CmsService, TypeOrmModule],
})
export class CmsModule {}
