import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CmsContent } from './entities/cms-content.entity';
import { CmsFaq } from './entities/cms-faq.entity';
import { CmsProduct } from './entities/cms-product.entity';

@Module({
  imports: [TypeOrmModule.forFeature([CmsContent, CmsProduct, CmsFaq])],
  exports: [TypeOrmModule],
})
export class CmsModule {}
