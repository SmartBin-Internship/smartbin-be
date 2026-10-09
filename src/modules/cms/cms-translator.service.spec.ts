import { ConfigService } from '@nestjs/config';
import { CmsTranslatorService } from './cms-translator.service';
import { CmsLocale } from './cms-locale';

describe('CmsTranslatorService', () => {
  let env: Record<string, string | undefined>;
  let fetchMock: jest.SpyInstance;
  let service: CmsTranslatorService;

  const respond = (body: unknown, ok = true, status = 200) =>
    fetchMock.mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body),
    });

  beforeEach(() => {
    env = {};
    fetchMock = jest.spyOn(global, 'fetch');
    service = new CmsTranslatorService({
      get: (key: string) => env[key],
    } as unknown as ConfigService);
  });

  afterEach(() => fetchMock.mockRestore());

  it('uses the free endpoint without a key and joins its sentences', async () => {
    respond([
      [
        ['你好。', 'Hello.'],
        ['再见。', 'Bye.'],
      ],
    ]);

    await expect(service.translate('Hello. Bye.', CmsLocale.ZH)).resolves.toBe(
      '你好。再见。',
    );
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain('translate.googleapis.com/translate_a/single');
    expect(url).toContain('tl=zh-CN');
    expect(url).toContain('sl=en');
  });

  it('uses the Cloud Translation API when a key is set', async () => {
    env.GOOGLE_TRANSLATE_API_KEY = 'secret';
    respond({ data: { translations: [{ translatedText: 'សួស្តី' }] } });

    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBe(
      'សួស្តី',
    );
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      'https://translation.googleapis.com/language/translate/v2?key=secret',
    );
    expect(JSON.parse(init.body as string)).toEqual({
      q: 'Hello',
      source: 'en',
      target: 'km',
      format: 'text',
    });
  });

  it('returns null instead of throwing when the service errors', async () => {
    respond({}, false, 429);

    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBeNull();
  });

  it('returns null when the request itself fails', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));

    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBeNull();
  });

  it('returns null for an unexpected response shape', async () => {
    respond({ nope: true });

    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBeNull();
  });

  it('skips blank text and a disabled translator without calling out', async () => {
    await expect(service.translate('  ', CmsLocale.KM)).resolves.toBeNull();

    env.CMS_AUTO_TRANSLATE = 'false';
    expect(service.enabled).toBe(false);
    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBeNull();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('skips free-endpoint segments that are not translations', async () => {
    respond([[['你好', 'Hello'], 'junk', [42]]]);

    await expect(service.translate('Hello', CmsLocale.ZH)).resolves.toBe(
      '你好',
    );
  });

  it('returns null when the Cloud Translation API sends no translation', async () => {
    env.GOOGLE_TRANSLATE_API_KEY = 'secret';
    respond({ data: { translations: [] } });

    await expect(service.translate('Hello', CmsLocale.KM)).resolves.toBeNull();
  });

  describe('record overlays', () => {
    let translateSpy: jest.SpyInstance;

    beforeEach(() => {
      translateSpy = jest
        .spyOn(service, 'translate')
        .mockImplementation((text: string, locale: CmsLocale) =>
          Promise.resolve(`[${locale}] ${text}`),
        );
    });

    it('translates content text and fields, leaving references, identifiers and numbers alone', async () => {
      const cards = JSON.stringify([
        { icon: 'Truck', id: 'c1', title: 'Fast', count: 3, extra: null },
      ]);

      const result = await service.translateContent({
        heading: 'Hello',
        body: 'Body',
        buttonLabel: null,
        fields: {
          title: 'Hello',
          hero: 'media:hero.png',
          cards,
          phone: '012 345 678',
          blank: '  ',
        },
      });

      expect(result.km).toEqual({
        heading: '[km] Hello',
        body: '[km] Body',
        fields: {
          title: '[km] Hello',
          cards: JSON.stringify([
            {
              icon: 'Truck',
              id: 'c1',
              title: '[km] Fast',
              count: 3,
              extra: null,
            },
          ]),
        },
      });
      expect(result.zh?.heading).toBe('[zh] Hello');
      // `heading` and `fields.title` share one request per locale.
      expect(
        translateSpy.mock.calls.filter(
          ([text, locale]) => text === 'Hello' && locale === CmsLocale.KM,
        ),
      ).toHaveLength(1);
      expect(translateSpy).not.toHaveBeenCalledWith(
        '012 345 678',
        expect.anything(),
      );
    });

    it('keeps the previous overlay for unchanged English and retranslates the rest', async () => {
      const result = await service.translateContent(
        { heading: 'Hello', body: 'New body', fields: { title: 'Title' } },
        {
          heading: 'Hello',
          body: 'Old body',
          fields: { title: 'Title' },
          translations: {
            km: {
              heading: 'hand-written heading',
              body: 'old km body',
              fields: { title: 'hand-written title' },
            },
          },
        },
      );

      expect(result.km).toEqual({
        heading: 'hand-written heading',
        body: '[km] New body',
        fields: { title: 'hand-written title' },
      });
      expect(result.zh).toEqual({
        heading: '[zh] Hello',
        body: '[zh] New body',
        fields: { title: '[zh] Title' },
      });
    });

    it('leaves out every locale when nothing could be translated', async () => {
      translateSpy.mockResolvedValue(null);

      await expect(
        service.translateContent({
          heading: 'Hello',
          fields: {
            cards: '[{"title":"A"}]',
            broken: '{not json',
            list: '[1]',
          },
        }),
      ).resolves.toEqual({});
    });

    it('translates FAQs, reusing an unchanged question', async () => {
      const result = await service.translateFaq(
        { question: 'Q?', answer: 'A.' },
        {
          question: 'Q?',
          answer: 'Old A.',
          translations: { zh: { question: 'hand-written Q' } },
        },
      );

      expect(result).toEqual({
        km: { question: '[km] Q?', answer: '[km] A.' },
        zh: { question: 'hand-written Q', answer: '[zh] A.' },
      });
    });

    it('translates products, reusing unchanged lists and specification cells', async () => {
      const result = await service.translateProduct(
        {
          name: 'Bin',
          tagline: null,
          description: 'Desc',
          badge: '',
          features: ['Fast', 'Solar'],
          benefits: ['Same'],
          applications: [],
          specifications: [
            { id: 's1', label: 'Capacity', value: '120 L' },
            { id: 's2', label: 'Size', value: '40' },
          ],
        },
        {
          name: 'Bin',
          benefits: ['Same'],
          specifications: [{ id: 's1', label: 'Capacity', value: '100 L' }],
          translations: {
            km: {
              name: 'hand-written name',
              benefits: ['hand-written same'],
              specifications: [{ id: 's1', label: 'hand-written capacity' }],
            },
          },
        },
      );

      expect(result.km).toEqual({
        name: 'hand-written name',
        description: '[km] Desc',
        features: ['[km] Fast', '[km] Solar'],
        benefits: ['hand-written same'],
        specifications: [
          { id: 's1', label: 'hand-written capacity', value: '[km] 120 L' },
          { id: 's2', label: '[km] Size' },
        ],
      });
      expect(result.zh?.benefits).toEqual(['[zh] Same']);
      expect(result.zh?.name).toBe('[zh] Bin');
    });

    it('keeps a failed list entry in English and drops lists and specs that failed entirely', async () => {
      translateSpy.mockImplementation((text: string, locale: CmsLocale) =>
        Promise.resolve(text === 'Solar' ? null : `[${locale}] ${text}`),
      );

      const result = await service.translateProduct({
        features: ['Fast', 'Solar'],
        benefits: ['Solar'],
        specifications: [{ id: 's1', label: 'Solar', value: 'Solar' }],
      });

      expect(result.km).toEqual({ features: ['[km] Fast', 'Solar'] });
    });

    it('never has more than four requests in flight', async () => {
      let active = 0;
      let peak = 0;
      translateSpy.mockImplementation(async (text: string) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        return text;
      });

      const features = Array.from({ length: 10 }, (_, i) => `Feature ${i}`);
      const result = await service.translateProduct({ features });

      expect(peak).toBe(4);
      expect(result.km?.features).toEqual(features);
      expect(translateSpy).toHaveBeenCalledTimes(20);
    });
  });
});
