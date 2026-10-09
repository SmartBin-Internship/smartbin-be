import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { ValidationPipe } from '../../../common/pipes/validation.pipe';
import { CmsFaqType } from '../entities/cms-faq.entity';
import {
  LegacyCmsFaqCategory,
  QueryPublicFaqsDto,
  resolveQueryFaqType,
} from './query-public-faqs.dto';

/**
 * `GET /public/faqs` is unauthenticated and answers whatever bundle a browser
 * already has. The global pipe runs `forbidNonWhitelisted`, so the retired
 * `category` param has to stay on the DTO for a release — dropping it turns
 * every cached visitor's FAQ page into a 400. These tests pin that, and the
 * bound on it: nothing beyond the two known fields is tolerated.
 *
 * Delete this file with `LegacyCmsFaqCategory`.
 */
describe('QueryPublicFaqsDto', () => {
  const pipe = new ValidationPipe();

  const meta: ArgumentMetadata = {
    type: 'query',
    metatype: QueryPublicFaqsDto,
    data: '',
  };

  const transform = (query: object) => pipe.transform(query, meta);

  it('accepts the current type filter', async () => {
    await expect(transform({ type: 'monitoring' })).resolves.toMatchObject({
      type: CmsFaqType.MONITORING,
    });
  });

  it('accepts a legacy category from a cached client', async () => {
    await expect(transform({ category: 'General' })).resolves.toMatchObject({
      category: LegacyCmsFaqCategory.GENERAL,
    });
  });

  it('accepts a query with no filter at all', async () => {
    await expect(transform({})).resolves.toEqual({});
  });

  it('accepts a supported public language', async () => {
    await expect(transform({ lang: 'km' })).resolves.toMatchObject({
      lang: 'km',
    });
  });

  it('rejects an unsupported public language', async () => {
    await expect(transform({ lang: 'fr' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a category that was never in the retired enum', async () => {
    await expect(transform({ category: 'Sponsorship' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  // The legacy field is a narrow exception, not an open door: the whitelist
  // still holds for everything else.
  it('rejects an unknown query parameter', async () => {
    await expect(transform({ topic: 'general' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  describe('resolveQueryFaqType', () => {
    it('is undefined when neither field is set', () => {
      expect(resolveQueryFaqType({})).toBeUndefined();
    });

    it('passes the current field straight through', () => {
      expect(resolveQueryFaqType({ type: CmsFaqType.COLLECTION })).toBe(
        CmsFaqType.COLLECTION,
      );
    });

    it.each([
      [LegacyCmsFaqCategory.GENERAL, CmsFaqType.GENERAL],
      [LegacyCmsFaqCategory.SMARTBIN_USAGE, CmsFaqType.PRODUCTS],
      [LegacyCmsFaqCategory.COLLECTION, CmsFaqType.COLLECTION],
      // The migration collapsed both of these into `support`; so does this.
      [LegacyCmsFaqCategory.BILLING, CmsFaqType.SUPPORT],
      [LegacyCmsFaqCategory.TROUBLESHOOTING, CmsFaqType.SUPPORT],
    ])('maps %s onto %s', (category, type) => {
      expect(resolveQueryFaqType({ category })).toBe(type);
    });

    it('prefers the current field when a client sends both', () => {
      expect(
        resolveQueryFaqType({
          type: CmsFaqType.INSTALLATION,
          category: LegacyCmsFaqCategory.GENERAL,
        }),
      ).toBe(CmsFaqType.INSTALLATION);
    });
  });
});
