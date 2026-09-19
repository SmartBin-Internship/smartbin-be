import { ApiProperty, PartialType } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { CreateCmsProductDto } from './create-cms-product.dto';

// `skipNullProperties: false` makes an explicit `null` fall through to the
// field's own validators (so `null` on a non-nullable column is rejected with a
// 400 instead of reaching Postgres and 500ing), while an omitted field is still
// skipped and a nullable field's own `@IsOptional()` still permits clearing it.
//
// This only covers fields that are *required* on create. Fields optional on
// create (arrays, `status`) carry their own decorator: `@ValidateIf` on the
// non-nullable ones (rejects `null`), `@IsOptional()` on the nullable ones
// (permits `null`). See `create-cms-product.dto.ts`.
export class UpdateCmsProductDto extends PartialType(CreateCmsProductDto, {
  skipNullProperties: false,
}) {
  // Required optimistic-concurrency precondition — see
  // `CmsService.applyVersionedUpdate`. Not part of `CreateCmsProductDto`: a
  // new row always starts at version 1, so a create never needs to submit one.
  @ApiProperty({
    description:
      'Version last read by the client. The update is rejected with 409 if it no longer matches the stored row.',
  })
  @IsInt()
  @Min(1)
  version!: number;
}
