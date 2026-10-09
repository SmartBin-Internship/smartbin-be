import {
  CmsLocale,
  localizeContent,
  localizeFaq,
  localizeProduct,
} from './cms-locale';
import type { CmsContent } from './entities/cms-content.entity';
import type { CmsFaq } from './entities/cms-faq.entity';
import type { CmsProduct } from './entities/cms-product.entity';

function content(overrides: Partial<CmsContent> = {}): CmsContent {
  return {
    id: 'c1',
    heading: 'Get in Touch',
    body: 'We are here to help.',
    buttonLabel: 'Contact',
    fields: {
      title: 'Get in Touch',
      body: 'We are here to help.',
      image: 'media:hero.png',
    },
    translations: {},
    ...overrides,
  } as CmsContent;
}

function faq(overrides: Partial<CmsFaq> = {}): CmsFaq {
  return {
    id: 'f1',
    question: 'What is a Smart Bin?',
    answer: 'A connected bin.',
    translations: {},
    ...overrides,
  } as CmsFaq;
}

function product(overrides: Partial<CmsProduct> = {}): CmsProduct {
  return {
    id: 'p1',
    name: 'SmartBin Pro',
    tagline: 'AI-guided collection',
    description: 'An intelligent bin.',
    badge: 'New',
    price: '$4,200',
    images: ['https://cdn/p.png'],
    features: ['Fill-level monitoring'],
    benefits: ['Fewer overflows'],
    applications: ['Parks'],
    specifications: [
      { id: 'power', label: 'Power', value: 'Solar' },
      { id: 'ip', label: 'Ingress protection', value: 'IP67' },
    ],
    translations: {},
    ...overrides,
  } as CmsProduct;
}

describe('localizeContent', () => {
  const translated = content({
    translations: {
      km: {
        heading: 'ទំនាក់ទំនង',
        body: '',
        fields: { title: 'ទំនាក់ទំនងមកយើង', body: '  ' },
      },
    },
  });

  it('returns English, without the overlays, when no language is asked for', () => {
    const result = localizeContent(translated);
    expect(result.heading).toBe('Get in Touch');
    expect(result).not.toHaveProperty('translations');
  });

  it.each([CmsLocale.EN, CmsLocale.ZH])(
    'returns English for %s when there is nothing to overlay',
    (lang) => {
      expect(localizeContent(translated, lang).heading).toBe('Get in Touch');
    },
  );

  it('overlays translated text and falls back to English for blanks', () => {
    const result = localizeContent(translated, CmsLocale.KM);
    expect(result.heading).toBe('ទំនាក់ទំនង');
    expect(result.body).toBe('We are here to help.');
    expect(result.buttonLabel).toBe('Contact');
  });

  it('merges translated fields key by key, keeping shared image keys', () => {
    expect(localizeContent(translated, CmsLocale.KM).fields).toEqual({
      title: 'ទំនាក់ទំនងមកយើង',
      body: 'We are here to help.',
      image: 'media:hero.png',
    });
  });

  it('keeps fields untouched when the translation has none', () => {
    const record = content({
      fields: null,
      translations: { km: { heading: 'ចំណងជើង' } },
    });
    expect(localizeContent(record, CmsLocale.KM).fields).toBeNull();
  });

  it('builds fields from the translation when the English record has none', () => {
    const record = content({
      fields: null,
      translations: { km: { fields: { title: 'ចំណងជើង' } } },
    });
    expect(localizeContent(record, CmsLocale.KM).fields).toEqual({
      title: 'ចំណងជើង',
    });
  });

  it('tolerates a legacy row whose translations column is null', () => {
    const record = content({ translations: null as never });
    expect(localizeContent(record, CmsLocale.KM).heading).toBe('Get in Touch');
  });
});

describe('localizeFaq', () => {
  it('overlays the question and keeps the English answer when untranslated', () => {
    const result = localizeFaq(
      faq({ translations: { zh: { question: '什么是 Smart Bin？' } } }),
      CmsLocale.ZH,
    );
    expect(result.question).toBe('什么是 Smart Bin？');
    expect(result.answer).toBe('A connected bin.');
    expect(result).not.toHaveProperty('translations');
  });

  it('returns English when the language has no translation', () => {
    expect(localizeFaq(faq(), CmsLocale.KM).question).toBe(
      'What is a Smart Bin?',
    );
  });
});

describe('localizeProduct', () => {
  const translated = product({
    translations: {
      km: {
        name: 'SmartBin Pro',
        tagline: 'ការប្រមូលសំរាមដោយ AI',
        badge: '',
        features: ['តាមដានកម្រិតពេញ'],
        benefits: [],
        specifications: [
          { id: 'power', label: 'ថាមពល', value: 'ពន្លឺព្រះអាទិត្យ' },
          { id: 'ip', label: 'ការការពារ' },
          { id: 'gone', label: 'No longer on the product' },
        ],
      },
    },
  });

  it('overlays text and lists, falling back to English for blanks and empty lists', () => {
    const result = localizeProduct(translated, CmsLocale.KM);
    expect(result.tagline).toBe('ការប្រមូលសំរាមដោយ AI');
    expect(result.description).toBe('An intelligent bin.');
    expect(result.badge).toBe('New');
    expect(result.features).toEqual(['តាមដានកម្រិតពេញ']);
    expect(result.benefits).toEqual(['Fewer overflows']);
    expect(result.applications).toEqual(['Parks']);
  });

  it('matches specification rows by id and keeps untranslated values', () => {
    expect(localizeProduct(translated, CmsLocale.KM).specifications).toEqual([
      { id: 'power', label: 'ថាមពល', value: 'ពន្លឺព្រះអាទិត្យ' },
      { id: 'ip', label: 'ការការពារ', value: 'IP67' },
    ]);
  });

  it('never translates shared fields such as price and images', () => {
    const result = localizeProduct(translated, CmsLocale.KM);
    expect(result.price).toBe('$4,200');
    expect(result.images).toEqual(['https://cdn/p.png']);
    expect(result).not.toHaveProperty('translations');
  });

  it('keeps English specifications when the translation lists none', () => {
    const record = product({ translations: { zh: { name: '智能垃圾桶' } } });
    const result = localizeProduct(record, CmsLocale.ZH);
    expect(result.name).toBe('智能垃圾桶');
    expect(result.specifications).toEqual(record.specifications);
  });
});
