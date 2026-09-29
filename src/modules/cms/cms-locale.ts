import type { CmsContent } from './entities/cms-content.entity';
import type { CmsFaq } from './entities/cms-faq.entity';
import type { CmsProduct } from './entities/cms-product.entity';

/**
 * Languages the public website can be served in. English is the source
 * language: it lives in each CMS record's own columns, so it is always
 * complete. Every other language is an optional overlay kept in the record's
 * `translations` column.
 */
export enum CmsLocale {
  EN = 'en',
  KM = 'km',
  ZH = 'zh',
}

/** The locales a record's `translations` column may hold (all but the source). */
export const TRANSLATION_LOCALES = [CmsLocale.KM, CmsLocale.ZH] as const;
export type TranslationLocale = (typeof TRANSLATION_LOCALES)[number];

/** Per-locale overlays; a missing locale or field falls back to English. */
export type CmsTranslations<T> = Partial<Record<TranslationLocale, T>>;

/**
 * The translatable part of a content section. `fields` is merged key by key
 * over the English `fields`, so a translation only lists the keys it changes
 * (image and record-picker keys stay shared across languages — see
 * `IsCmsTranslations`).
 */
export interface CmsContentTranslation {
  heading?: string;
  body?: string;
  buttonLabel?: string;
  fields?: Record<string, string>;
}

export interface CmsFaqTranslation {
  question?: string;
  answer?: string;
}

/**
 * A translated specification row. Matched to the English row by `id`, so only
 * the label/value that differ need translating (e.g. "IP67" never does).
 */
export interface CmsProductSpecificationTranslation {
  id: string;
  label?: string;
  value?: string;
}

export interface CmsProductTranslation {
  name?: string;
  tagline?: string;
  description?: string;
  badge?: string;
  features?: string[];
  benefits?: string[];
  applications?: string[];
  specifications?: CmsProductSpecificationTranslation[];
}

/** What `/public/*` returns: the record in one language, without the overlays. */
export type Localized<T extends { translations?: unknown }> = Omit<
  T,
  'translations'
>;

/** A translated string, or the English one when the translation is blank. */
function pick(translated: string | undefined, english: string): string;
function pick(
  translated: string | undefined,
  english: string | null | undefined,
): string | null | undefined;
function pick(
  translated: string | undefined,
  english: string | null | undefined,
) {
  return translated?.trim() ? translated : english;
}

/** A translated list, or the English one when the translation has no entries. */
function pickList(translated: string[] | undefined, english: string[]) {
  return translated?.length ? translated : english;
}

function overlayFor<T>(
  translations: CmsTranslations<T> | null | undefined,
  lang: CmsLocale | undefined,
): T | undefined {
  if (!lang || lang === CmsLocale.EN) return undefined;
  return translations?.[lang];
}

export function localizeContent(
  record: CmsContent,
  lang?: CmsLocale,
): Localized<CmsContent> {
  const { translations, ...english } = record;
  const t = overlayFor(translations, lang);
  if (!t) return english;

  const translatedFields = Object.entries(t.fields ?? {}).filter(([, value]) =>
    value.trim(),
  );

  return {
    ...english,
    heading: pick(t.heading, english.heading),
    body: pick(t.body, english.body),
    buttonLabel: pick(t.buttonLabel, english.buttonLabel),
    fields:
      translatedFields.length > 0
        ? { ...(english.fields ?? {}), ...Object.fromEntries(translatedFields) }
        : english.fields,
  };
}

export function localizeFaq(
  record: CmsFaq,
  lang?: CmsLocale,
): Localized<CmsFaq> {
  const { translations, ...english } = record;
  const t = overlayFor(translations, lang);
  if (!t) return english;

  return {
    ...english,
    question: pick(t.question, english.question),
    answer: pick(t.answer, english.answer),
  };
}

export function localizeProduct(
  record: CmsProduct,
  lang?: CmsLocale,
): Localized<CmsProduct> {
  const { translations, ...english } = record;
  const t = overlayFor(translations, lang);
  if (!t) return english;

  const specById = new Map((t.specifications ?? []).map((s) => [s.id, s]));

  return {
    ...english,
    name: pick(t.name, english.name),
    tagline: pick(t.tagline, english.tagline),
    description: pick(t.description, english.description),
    badge: pick(t.badge, english.badge),
    features: pickList(t.features, english.features),
    benefits: pickList(t.benefits, english.benefits),
    applications: pickList(t.applications, english.applications),
    specifications: english.specifications.map((spec) => {
      const translated = specById.get(spec.id);
      return {
        ...spec,
        label: pick(translated?.label, spec.label),
        value: pick(translated?.value, spec.value),
      };
    }),
  };
}
