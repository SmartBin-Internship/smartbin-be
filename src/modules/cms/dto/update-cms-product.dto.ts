import { PartialType } from '@nestjs/swagger';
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
}) {}
