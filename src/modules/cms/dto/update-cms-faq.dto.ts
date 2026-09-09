import { PartialType } from '@nestjs/swagger';
import { CreateCmsFaqDto } from './create-cms-faq.dto';

// See `update-cms-product.dto.ts` for why `skipNullProperties: false`.
export class UpdateCmsFaqDto extends PartialType(CreateCmsFaqDto, {
  skipNullProperties: false,
}) {}
