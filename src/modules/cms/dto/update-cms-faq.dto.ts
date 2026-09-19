import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { CreateCmsFaqDto } from './create-cms-faq.dto';

// See `update-cms-product.dto.ts` for why `skipNullProperties: false`.
export class UpdateCmsFaqDto extends PartialType(CreateCmsFaqDto, {
  skipNullProperties: false,
}) {
  // Required optimistic-concurrency precondition — see
  // `CmsService.applyVersionedUpdate`. Not part of `CreateCmsFaqDto`: a new row
  // always starts at version 1, so a create never needs to submit one.
  @ApiProperty({
    description:
      'Version last read by the client. The update is rejected with 409 if it no longer matches the stored row.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}
