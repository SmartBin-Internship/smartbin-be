import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  CONTENT_TRANSLATION_SCHEMA,
  FAQ_TRANSLATION_SCHEMA,
  PRODUCT_TRANSLATION_SCHEMA,
  translationsProblem,
} from './is-cms-translations.validator';
import { CreateCmsContentDto } from './create-cms-content.dto';
import { UpdateCmsFaqDto } from './update-cms-faq.dto';
import { CreateCmsProductDto } from './create-cms-product.dto';

describe('translationsProblem', () => {
  it.each([
    [{}],
    [{ km: {} }],
    [{ km: { heading: 'ចំណងជើង', fields: { title: 'ចំណងជើង' } } }],
    // Prose that merely mentions "media:" or contains other text is fine.
    [{ zh: { fields: { body: 'Follow us on social media: @smartbin' } } }],
  ])('accepts a valid content map %j', (value) => {
    expect(translationsProblem(value, CONTENT_TRANSLATION_SCHEMA)).toBeNull();
  });

  it.each([
    [null, 'translations must be an object'],
    [[], 'translations must be an object'],
    [{ en: {} }, 'only accepts the locales km, zh'],
    [{ km: 'text' }, 'translations.km must be an object'],
    [{ km: { title: 'x' } }, 'translations.km.title is not a translatable'],
    [{ km: { heading: 1 } }, 'translations.km.heading must be a string'],
    [
      { km: { heading: 'x'.repeat(256) } },
      'translations.km.heading must be at most 255 characters',
    ],
    [{ km: { fields: [] } }, 'translations.km.fields must be an object'],
    [{ km: { fields: { title: 2 } } }, 'translations.km.fields.title must be'],
    [
      { km: { fields: { image: 'media:hero.png' } } },
      'images and picked records are shared',
    ],
    [
      {
        km: {
          fields: {
            products: 'x | 1b4e28ba-2fa1-11d2-883f-0016d3cca427',
          },
        },
      },
      'images and picked records are shared',
    ],
  ])('rejects %j', (value, message) => {
    expect(translationsProblem(value, CONTENT_TRANSLATION_SCHEMA)).toContain(
      message,
    );
  });

  it('validates product lists and specification rows', () => {
    expect(
      translationsProblem(
        {
          km: {
            features: ['a'],
            specifications: [{ id: 'power', label: 'ថាមពល' }],
          },
        },
        PRODUCT_TRANSLATION_SCHEMA,
      ),
    ).toBeNull();

    expect(
      translationsProblem(
        { km: { features: 'a' } },
        PRODUCT_TRANSLATION_SCHEMA,
      ),
    ).toContain('must be an array of strings');
    expect(
      translationsProblem(
        { km: { specifications: {} } },
        PRODUCT_TRANSLATION_SCHEMA,
      ),
    ).toContain('specifications must be an array');

    for (const spec of [
      'power',
      { label: 'no id' },
      { id: 'power', label: 3 },
      { id: 'power', value: false },
      { id: 'power', extra: 'x' },
    ]) {
      expect(
        translationsProblem(
          { km: { specifications: [spec] } },
          PRODUCT_TRANSLATION_SCHEMA,
        ),
      ).toContain('specifications[0] must be');
    }
  });

  it('only allows question and answer on FAQs', () => {
    expect(
      translationsProblem({ zh: { answer: '答案' } }, FAQ_TRANSLATION_SCHEMA),
    ).toBeNull();
    expect(
      translationsProblem({ zh: { type: 'general' } }, FAQ_TRANSLATION_SCHEMA),
    ).toContain('is not a translatable field');
  });
});

describe('@IsCmsTranslations on the write DTOs', () => {
  const validContent = {
    type: 'page',
    title: 'Home hero',
    page: 'home',
    section: 'hero',
    heading: 'Hello',
    body: 'World',
  };

  it('accepts a DTO without translations, and with a valid map', () => {
    for (const extra of [{}, { translations: { km: { heading: 'សួស្តី' } } }]) {
      const dto = plainToInstance(CreateCmsContentDto, {
        ...validContent,
        ...extra,
      });
      expect(validateSync(dto)).toHaveLength(0);
    }
  });

  it('reports the specific problem as the validation message', () => {
    const dto = plainToInstance(CreateCmsContentDto, {
      ...validContent,
      translations: { fr: { heading: 'Bonjour' } },
    });
    const [error] = validateSync(dto);
    expect(error.property).toBe('translations');
    expect(Object.values(error.constraints ?? {})[0]).toContain(
      'only accepts the locales km, zh',
    );
  });

  it('rejects an explicit null on the non-nullable column', () => {
    const dto = plainToInstance(UpdateCmsFaqDto, {
      version: 1,
      translations: null,
    });
    expect(validateSync(dto).map((e) => e.property)).toContain('translations');
  });

  it('validates product translations through the product DTO', () => {
    const dto = plainToInstance(CreateCmsProductDto, {
      name: 'Pro',
      capacity: '5L',
      tagline: 't',
      description: 'd',
      translations: { km: { features: 'not a list' } },
    });
    expect(validateSync(dto).map((e) => e.property)).toEqual(['translations']);
  });
});
