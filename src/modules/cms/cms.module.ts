import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsContent } from './entities/cms-content.entity';
import { CmsFaq } from './entities/cms-faq.entity';
import { CmsProduct } from './entities/cms-product.entity';
import { CmsService } from './cms.service';
import { CmsController } from './cms.controller';

@Module({
  imports: [TypeOrmModule.forFeature([CmsContent, CmsProduct, CmsFaq])],
  controllers: [CmsController],
  providers: [CmsService],
  exports: [CmsService, TypeOrmModule],
})
export class CmsModule {}
