import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  TRANSLATION_LOCALES,
  type CmsContentTranslation,
  type CmsFaqTranslation,
  type CmsProductSpecificationTranslation,
  type CmsProductTranslation,
  type CmsTranslations,
  type TranslationLocale,
} from './cms-locale';
import { containsReference } from './dto/is-cms-translations.validator';

/** Google's code for each CMS translation locale. */
const GOOGLE_LOCALE: Record<TranslationLocale, string> = {
  km: 'km',
  zh: 'zh-CN',
};

const OFFICIAL_URL = 'https://translation.googleapis.com/language/translate/v2';
const FREE_URL = 'https://translate.googleapis.com/translate_a/single';
const TIMEOUT_MS = 8000;

/**
 * Most requests in flight at once, across every write. A product alone has
 * dozens of strings per locale, and the free endpoint rate-limits bursts.
 */
const MAX_CONCURRENT = 4;

/**
 * Keys inside a JSON-encoded content field (e.g. a section's `cards`) whose
 * values are identifiers, not copy — translating `icon: 'Truck'` would break
 * the icon lookup on the public site.
 */
const NON_TEXT_JSON_KEYS = new Set(['icon', 'id', 'image', 'url', 'href']);

/** The English copy of a content record that `translateContent` reads. */
export interface ContentSource {
  heading?: string | null;
  body?: string | null;
  buttonLabel?: string | null;
  fields?: Record<string, string> | null;
}

export interface FaqSource {
  question?: string | null;
  answer?: string | null;
}

export interface ProductSource {
  name?: string | null;
  tagline?: string | null;
  description?: string | null;
  badge?: string | null;
  features?: string[] | null;
  benefits?: string[] | null;
  applications?: string[] | null;
  specifications?: Array<{ id: string; label: string; value: string }> | null;
}

/** A record as it was stored before this write: English plus its overlays. */
type Previous<Source, Translation> =
  | (Source & { translations?: CmsTranslations<Translation> | null })
  | null
  | undefined;

type Translate = (
  text: string,
  locale: TranslationLocale,
) => Promise<string | null>;

/**
 * Runs at most `max` tasks at once. A finishing task hands its slot straight
 * to the next waiter, so a newcomer can never slip in and exceed `max`.
 */
function limiter(max: number) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= max) {
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      active++;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}

function sameList(
  a: unknown[] | null | undefined,
  b: unknown[] | null | undefined,
) {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

/** Drops `undefined` entries, so an overlay only lists what was translated. */
function compact<T extends object>(value: T): T | undefined {
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as T) : undefined;
}

/** A content `fields` value parsed as JSON, or `undefined` for plain text. */
function parseJson(value: string): object | undefined {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return undefined;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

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
  private readonly limit = limiter(MAX_CONCURRENT);

  constructor(private readonly config: ConfigService) {}

  get enabled(): boolean {
    return this.config.get<string>('CMS_AUTO_TRANSLATE') !== 'false';
  }

  // ---------------------------------------------------------------------------
  // Whole-record overlays
  //
  // Each builds the `translations` column for a record whose English is
  // `next`. A field whose English is unchanged from `previous` keeps the
  // overlay it already had (so a hand-written or seeded translation survives
  // an unrelated edit, and saving costs no requests); a changed or
  // untranslated one is machine-translated. A field that fails to translate is
  // left out, so the public site shows its English.
  // ---------------------------------------------------------------------------

  async translateContent(
    next: ContentSource,
    previous?: Previous<ContentSource, CmsContentTranslation>,
  ): Promise<CmsTranslations<CmsContentTranslation>> {
    const translate = this.session();
    return this.perLocale(async (locale) => {
      const old = previous?.translations?.[locale];
      const text = (key: 'heading' | 'body' | 'buttonLabel') =>
        this.field(translate, locale, next[key], previous?.[key], old?.[key]);

      const fields: Record<string, string> = {};
      await Promise.all(
        Object.entries(next.fields ?? {}).map(async ([key, english]) => {
          const reused =
            previous?.fields?.[key] === english
              ? old?.fields?.[key]
              : undefined;
          const translated = reused?.trim()
            ? reused
            : await this.contentField(translate, locale, english);
          if (translated) fields[key] = translated;
        }),
      );

      return compact<CmsContentTranslation>({
        heading: await text('heading'),
        body: await text('body'),
        buttonLabel: await text('buttonLabel'),
        fields: compact(fields),
      });
    });
  }

  async translateFaq(
    next: FaqSource,
    previous?: Previous<FaqSource, CmsFaqTranslation>,
  ): Promise<CmsTranslations<CmsFaqTranslation>> {
    const translate = this.session();
    return this.perLocale(async (locale) => {
      const old = previous?.translations?.[locale];
      const [question, answer] = await Promise.all(
        (['question', 'answer'] as const).map((key) =>
          this.field(translate, locale, next[key], previous?.[key], old?.[key]),
        ),
      );
      return compact<CmsFaqTranslation>({ question, answer });
    });
  }

  async translateProduct(
    next: ProductSource,
    previous?: Previous<ProductSource, CmsProductTranslation>,
  ): Promise<CmsTranslations<CmsProductTranslation>> {
    const translate = this.session();
    return this.perLocale(async (locale) => {
      const old = previous?.translations?.[locale];
      const text = (key: 'name' | 'tagline' | 'description' | 'badge') =>
        this.field(translate, locale, next[key], previous?.[key], old?.[key]);
      const list = (key: 'features' | 'benefits' | 'applications') =>
        sameList(next[key], previous?.[key]) && old?.[key]?.length
          ? Promise.resolve(old[key])
          : this.list(translate, locale, next[key]);

      const [name, tagline, description, badge] = await Promise.all(
        (['name', 'tagline', 'description', 'badge'] as const).map(text),
      );
      const [features, benefits, applications] = await Promise.all(
        (['features', 'benefits', 'applications'] as const).map(list),
      );
      const specifications = await this.specifications(
        translate,
        locale,
        next.specifications,
        previous?.specifications,
        old?.specifications,
      );

      return compact<CmsProductTranslation>({
        name,
        tagline,
        description,
        badge,
        features,
        benefits,
        applications,
        specifications,
      });
    });
  }

  /** Builds one overlay per locale, leaving out locales that came back empty. */
  private async perLocale<T>(
    build: (locale: TranslationLocale) => Promise<T | undefined>,
  ): Promise<CmsTranslations<T>> {
    const overlays = await Promise.all(TRANSLATION_LOCALES.map(build));
    return (
      compact(
        Object.fromEntries(
          TRANSLATION_LOCALES.map((locale, i) => [locale, overlays[i]]),
        ) as CmsTranslations<T>,
      ) ?? {}
    );
  }

  /**
   * `translate` for one record: rate-limited, and each distinct string is
   * requested once per locale (a section's `heading` usually repeats its
   * `fields.title`). Strings with no letters — phone numbers, prices — are
   * skipped so they are never localized into something else.
   */
  private session(): Translate {
    const cache = new Map<string, Promise<string | null>>();
    return (text, locale) => {
      if (!/\p{L}/u.test(text)) return Promise.resolve(null);
      const key = `${locale}\u0000${text}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = this.limit(() => this.translate(text, locale));
        cache.set(key, pending);
      }
      return pending;
    };
  }

  /** One string: the previous overlay if its English is unchanged, else fresh. */
  private async field(
    translate: Translate,
    locale: TranslationLocale,
    english: string | null | undefined,
    previousEnglish: string | null | undefined,
    previousTranslation: string | undefined,
  ): Promise<string | undefined> {
    if (!english?.trim()) return undefined;
    if (english === previousEnglish && previousTranslation?.trim()) {
      return previousTranslation;
    }
    return (await translate(english, locale)) ?? undefined;
  }

  /**
   * A list the public site swaps in whole, so it keeps every entry: one that
   * failed stays English rather than shortening the list.
   */
  private async list(
    translate: Translate,
    locale: TranslationLocale,
    english: string[] | null | undefined,
  ): Promise<string[] | undefined> {
    if (!english?.length) return undefined;
    const translated = await Promise.all(
      english.map((item) => translate(item, locale)),
    );
    if (translated.every((item) => item === null)) return undefined;
    return translated.map((item, i) => item ?? english[i]);
  }

  private async specifications(
    translate: Translate,
    locale: TranslationLocale,
    english: ProductSource['specifications'],
    previousEnglish: ProductSource['specifications'],
    previousTranslation: CmsProductSpecificationTranslation[] | undefined,
  ): Promise<CmsProductSpecificationTranslation[] | undefined> {
    const oldEnglish = new Map((previousEnglish ?? []).map((s) => [s.id, s]));
    const oldTranslated = new Map(
      (previousTranslation ?? []).map((s) => [s.id, s]),
    );
    const specs = await Promise.all(
      (english ?? []).map(async (spec) => {
        const [label, value] = await Promise.all(
          (['label', 'value'] as const).map((key) =>
            this.field(
              translate,
              locale,
              spec[key],
              oldEnglish.get(spec.id)?.[key],
              oldTranslated.get(spec.id)?.[key],
            ),
          ),
        );
        return label || value
          ? { id: spec.id, ...compact({ label, value }) }
          : undefined;
      }),
    );
    const translated = specs.filter((s) => s !== undefined);
    return translated.length > 0 ? translated : undefined;
  }

  /**
   * One content `fields` value. Images and picked records are shared across
   * languages (and the validator rejects them in a translation), JSON values
   * such as a section's `cards` are translated leaf by leaf so they still
   * parse, and anything else is plain text.
   */
  private async contentField(
    translate: Translate,
    locale: TranslationLocale,
    english: string,
  ): Promise<string | undefined> {
    if (!english.trim() || containsReference(english)) return undefined;

    const json = parseJson(english);
    if (!json) return (await translate(english, locale)) ?? undefined;

    let translatedAny = false;
    const walk = async (value: unknown, key?: string): Promise<unknown> => {
      if (typeof value === 'string') {
        if (
          (key !== undefined && NON_TEXT_JSON_KEYS.has(key)) ||
          containsReference(value)
        ) {
          return value;
        }
        const translated = await translate(value, locale);
        if (translated === null) return value;
        translatedAny = true;
        return translated;
      }
      if (Array.isArray(value)) {
        return Promise.all(value.map((item) => walk(item, key)));
      }
      if (value !== null && typeof value === 'object') {
        const entries = await Promise.all(
          Object.entries(value).map(
            async ([k, v]) => [k, await walk(v, k)] as const,
          ),
        );
        return Object.fromEntries(entries);
      }
      return value;
    };

    const translated = await walk(json);
    return translatedAny ? JSON.stringify(translated) : undefined;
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
