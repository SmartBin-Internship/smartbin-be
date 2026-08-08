import { PartialType, OmitType } from '@nestjs/swagger';
import { CreateBinDto } from './create-bin.dto';

// ownerId is intentionally excluded — reassignment should be a dedicated endpoint
export class UpdateBinDto extends PartialType(
  OmitType(CreateBinDto, ['ownerId'] as const),
) {}
