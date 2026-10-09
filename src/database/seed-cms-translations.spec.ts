import {
  CONTENT_TRANSLATION_SCHEMA,
  FAQ_TRANSLATION_SCHEMA,
  PRODUCT_TRANSLATION_SCHEMA,
  translationsProblem,
} from '../modules/cms/dto/is-cms-translations.validator';
import {
  contentTranslations,
  faqTranslations,
  productTranslations,
} from './seed-cms-translations';

/**
 * The seed writes straight through TypeORM, skipping the DTO validation the
 * admin API applies — so check its translations against the same rules here.
 */
describe('seed CMS translations', () => {
  it.each([
    ['product', productTranslations, PRODUCT_TRANSLATION_SCHEMA],
    ['FAQ', faqTranslations, FAQ_TRANSLATION_SCHEMA],
    ['content', contentTranslations, CONTENT_TRANSLATION_SCHEMA],
  ] as const)('every %s translation is valid', (_, map, schema) => {
    for (const [key, translations] of Object.entries(map)) {
      expect({
        key,
        problem: translationsProblem(translations, schema),
      }).toEqual({ key, problem: null });
      // Both non-English locales are seeded for every row.
      expect(Object.keys(translations).sort()).toEqual(['km', 'zh']);
    }
  });

  it('keeps translated card/step lists as valid JSON the site can parse', () => {
    for (const translations of Object.values(contentTranslations)) {
      for (const overlay of Object.values(translations)) {
        for (const key of ['steps', 'cards'] as const) {
          const value = overlay?.fields?.[key];
          if (value) expect(Array.isArray(JSON.parse(value))).toBe(true);
        }
      }
    }
  });
});
