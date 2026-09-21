import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

/**
 * Query string of `DELETE /cms/contents/:id`, `DELETE /cms/products/:id` and
 * `DELETE /cms/faqs/:id`.
 *
 * A delete is as destructive a write as an update, so it carries the same
 * optimistic-concurrency precondition every PATCH does (see
 * `CmsService.applyVersionedDelete`). Without it, an admin whose list was
 * loaded before someone else's edit could confirm a delete from that stale
 * row and take the newer record with it — the update path's `version` guard
 * would never see the request.
 *
 * `@Type(() => Number)` because query parameters arrive as strings; the
 * global `ValidationPipe` runs with `transform: true`.
 */
export class DeleteCmsRecordDto {
  @ApiProperty({
    description:
      'Version last read by the client. The delete is rejected with 409 if it no longer matches the stored row.',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;
}
