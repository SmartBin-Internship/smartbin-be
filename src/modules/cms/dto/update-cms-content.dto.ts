import { ApiProperty } from '@nestjs/swagger';
import { PartialType } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { CreateCmsContentDto } from './create-cms-content.dto';

// See `update-cms-product.dto.ts` for why `skipNullProperties: false`.
export class UpdateCmsContentDto extends PartialType(CreateCmsContentDto, {
  skipNullProperties: false,
}) {
  // Required optimistic-concurrency precondition — see
  // `CmsService.applyVersionedUpdate`. Not part of `CreateCmsContentDto`: a
  // new row always starts at version 1, so a create never needs to submit one.
  @ApiProperty({
    description:
      'Version last read by the client. The update is rejected with 409 if it no longer matches the stored row.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}
