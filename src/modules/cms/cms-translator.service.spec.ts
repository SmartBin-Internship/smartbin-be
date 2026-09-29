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
});
