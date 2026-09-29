import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { TranslationLocale } from './cms-locale';

/** Google's code for each CMS translation locale. */
const GOOGLE_LOCALE: Record<TranslationLocale, string> = {
  km: 'km',
  zh: 'zh-CN',
};

const OFFICIAL_URL = 'https://translation.googleapis.com/language/translate/v2';
const FREE_URL = 'https://translate.googleapis.com/translate_a/single';
const TIMEOUT_MS = 8000;

/**
 * Machine-translates English CMS copy so records an admin writes in English
 * still reach Khmer/Chinese visitors — the admin has no translation fields.
 *
 * Uses the Google Cloud Translation API when `GOOGLE_TRANSLATE_API_KEY` is
 * set, otherwise Google's free keyless endpoint (unofficial and rate-limited,
 * so set a key in production). `CMS_AUTO_TRANSLATE=false` turns it off.
 *
 * Never throws: a failed translation returns `null` and the caller leaves the
 * field to the public site's English fallback, so a translation outage can
 * never block an admin's save.
 */
@Injectable()
export class CmsTranslatorService {
  private readonly logger = new Logger(CmsTranslatorService.name);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return this.config.get<string>('CMS_AUTO_TRANSLATE') !== 'false';
  }

  /** `text` (English) in `locale`, or `null` when it could not be translated. */
  async translate(
    text: string,
    locale: TranslationLocale,
  ): Promise<string | null> {
    if (!this.enabled || !text.trim()) return null;

    const target = GOOGLE_LOCALE[locale];
    const apiKey = this.config.get<string>('GOOGLE_TRANSLATE_API_KEY');
    try {
      const translated = apiKey
        ? await this.translateOfficial(text, target, apiKey)
        : await this.translateFree(text, target);
      return translated?.trim() ? translated : null;
    } catch (error) {
      this.logger.warn(
        `Could not translate CMS text to ${locale}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  private async translateOfficial(
    text: string,
    target: string,
    apiKey: string,
  ): Promise<string | undefined> {
    const res = await fetch(
      `${OFFICIAL_URL}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: text, source: 'en', target, format: 'text' }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`Google Translate responded ${res.status}`);
    const body = (await res.json()) as {
      data?: { translations?: { translatedText?: string }[] };
    };
    return body.data?.translations?.[0]?.translatedText;
  }

  private async translateFree(
    text: string,
    target: string,
  ): Promise<string | undefined> {
    const params = new URLSearchParams({
      client: 'gtx',
      sl: 'en',
      tl: target,
      dt: 't',
      q: text,
    });
    const res = await fetch(`${FREE_URL}?${params.toString()}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Google Translate responded ${res.status}`);
    // `[[["translated segment", "source segment", ...], ...], ...]` — one
    // entry per sentence, so join them back together.
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body) || !Array.isArray(body[0])) return undefined;
    return (body[0] as unknown[])
      .map((segment) =>
        Array.isArray(segment) && typeof segment[0] === 'string'
          ? segment[0]
          : '',
      )
      .join('');
  }
}
