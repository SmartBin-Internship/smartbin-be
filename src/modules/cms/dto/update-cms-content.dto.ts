import { PartialType } from '@nestjs/swagger';
import { CreateCmsContentDto } from './create-cms-content.dto';

// See `update-cms-product.dto.ts` for why `skipNullProperties: false`.
export class UpdateCmsContentDto extends PartialType(CreateCmsContentDto, {
  skipNullProperties: false,
}) {}
