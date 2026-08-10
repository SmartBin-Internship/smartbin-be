import { IsOptional, IsUUID } from 'class-validator';

export class QueryCollectionLogDto {
  @IsOptional()
  @IsUUID('4')
  binId?: string;

  @IsOptional()
  @IsUUID('4')
  collectorId?: string;

  @IsOptional()
  @IsUUID('4')
  ownerId?: string;
}
