import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional } from 'class-validator';
import { CmsFaqType } from '../entities/cms-faq.entity';
import { CmsLocale } from '../cms-locale';

/**
 * The pre-`ReplaceCmsFaqCategoryWithType` classification, kept only so a
 * public visitor holding a cached bundle of the old site keeps getting FAQs.
 *
 * `/public/faqs` is unauthenticated and served to whatever JavaScript a
 * browser already has, which is not redeployed when the API is: a visitor
 * mid-session when this ships still sends `?category=General`, and
 * `forbidNonWhitelisted` would answer that with a 400 on a public page until
 * they hard-reload. Nothing else needs this — the admin write path never
 * accepted `category` and must not start.
 *
 * @deprecated Delete this, `QueryPublicFaqsDto.category` and
 * `LEGACY_CATEGORY_TO_FAQ_TYPE` one release after smartbin-be #40 ships, by
 * which point no cached bundle still sends it.
 */
export enum LegacyCmsFaqCategory {
  GENERAL = 'General',
  SMARTBIN_USAGE = 'SmartBin Usage',
  COLLECTION = 'Collection',
  BILLING = 'Billing',
  TROUBLESHOOTING = 'Troubleshooting',
}

/**
 * The retired categories onto the current types — the same table
 * `ReplaceCmsFaqCategoryWithType` migrates stored rows with, so a legacy
 * filter selects exactly the rows it selected before the migration ran.
 *
 * @deprecated See `LegacyCmsFaqCategory`.
 */
export const LEGACY_CATEGORY_TO_FAQ_TYPE: Record<
  LegacyCmsFaqCategory,
  CmsFaqType
> = {
  [LegacyCmsFaqCategory.GENERAL]: CmsFaqType.GENERAL,
  [LegacyCmsFaqCategory.SMARTBIN_USAGE]: CmsFaqType.PRODUCTS,
  [LegacyCmsFaqCategory.COLLECTION]: CmsFaqType.COLLECTION,
  // Both retired topics answered the same surface, so both land on `support`.
  [LegacyCmsFaqCategory.BILLING]: CmsFaqType.SUPPORT,
  [LegacyCmsFaqCategory.TROUBLESHOOTING]: CmsFaqType.SUPPORT,
};

export class QueryPublicFaqsDto {
  @ApiPropertyOptional({
    description: 'Requested public-site language',
    enum: CmsLocale,
  })
  @IsOptional()
  @IsEnum(CmsLocale)
  lang?: CmsLocale;

  @ApiPropertyOptional({
    description: 'Filter by question type',
    enum: CmsFaqType,
  })
  @IsOptional()
  @IsEnum(CmsFaqType)
  type?: CmsFaqType;

  /** @deprecated Superseded by `type` — see `LegacyCmsFaqCategory`. */
  @ApiPropertyOptional({
    deprecated: true,
    description:
      'Deprecated: the pre-rename classification, accepted from cached clients and mapped onto `type`. Ignored when `type` is also sent.',
    enum: LegacyCmsFaqCategory,
  })
  @IsOptional()
  @IsEnum(LegacyCmsFaqCategory)
  category?: LegacyCmsFaqCategory;
}

/**
 * The type a public FAQ query filters on, whichever field carried it.
 *
 * `type` wins outright when both are present: a client sending both is one
 * mid-upgrade, and the current field is the one it means.
 */
export function resolveQueryFaqType(
  query: QueryPublicFaqsDto,
): CmsFaqType | undefined {
  if (query.type) return query.type;
  return query.category
    ? LEGACY_CATEGORY_TO_FAQ_TYPE[query.category]
    : undefined;
}
