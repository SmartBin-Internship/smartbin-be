import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsUUID, ValidateNested } from 'class-validator';
import { CreateCmsContentDto } from './create-cms-content.dto';
import { UpdateCmsContentDto } from './update-cms-content.dto';
import { IsNonEmptyBatch } from './is-non-empty-batch.validator';

export class CmsContentBatchItemDto extends UpdateCmsContentDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  id!: string;
}

/**
 * Body for `PATCH /cms/contents/batch` — the whole body is applied inside a
 * single database transaction (see `CmsService.batchUpdateContent`): if any
 * one record fails to create, 404s, 409s (stale `version`), or fails its
 * reference check, none of the body's records are persisted.
 *
 * `creates` carries the page's sections that have no row yet and `items`
 * those that do. Both live in the same request precisely so a page whose
 * sections share one publish status (the Home page) can be saved as one
 * all-or-nothing operation even the first time it is filled in: sending the
 * creates separately beforehand would publish the first of them immediately,
 * leaving the public page partially filled if a later record failed.
 *
 * Both lists default to empty, so a caller can send either one alone — but a
 * body with neither is rejected rather than returning an empty success that
 * would look to the client like the save landed.
 */
export class BatchUpdateCmsContentDto {
  @ApiPropertyOptional({ type: [CreateCmsContentDto], default: [] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateCmsContentDto)
  creates: CreateCmsContentDto[] = [];

  @ApiPropertyOptional({ type: [CmsContentBatchItemDto], default: [] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CmsContentBatchItemDto)
  @IsNonEmptyBatch(['creates', 'items'])
  items: CmsContentBatchItemDto[] = [];
}
