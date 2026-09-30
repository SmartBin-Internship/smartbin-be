import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { TRANSLATION_LOCALES } from '../cms-locale';

/** How one translatable field of a CMS record must be shaped. */
export type TranslationFieldRule =
  | { kind: 'string'; maxLength?: number }
  | { kind: 'stringList' }
  | { kind: 'textFields' }
  | { kind: 'specList' };

export type TranslationSchema = Record<string, TranslationFieldRule>;

export const CONTENT_TRANSLATION_SCHEMA: TranslationSchema = {
  heading: { kind: 'string', maxLength: 255 },
  body: { kind: 'string' },
  buttonLabel: { kind: 'string', maxLength: 255 },
  fields: { kind: 'textFields' },
};

export const FAQ_TRANSLATION_SCHEMA: TranslationSchema = {
  question: { kind: 'string', maxLength: 500 },
  answer: { kind: 'string' },
};

export const PRODUCT_TRANSLATION_SCHEMA: TranslationSchema = {
  name: { kind: 'string', maxLength: 255 },
  tagline: { kind: 'string', maxLength: 255 },
  description: { kind: 'string' },
  badge: { kind: 'string', maxLength: 100 },
  features: { kind: 'stringList' },
  benefits: { kind: 'stringList' },
  applications: { kind: 'stringList' },
  specifications: { kind: 'specList' },
};

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A `media:<key>` token or a bare record id — see `CmsService.extractMediaKeys`. */
function isReference(token: string): boolean {
  return token.startsWith('media:') || UUID_PATTERN.test(token);
}

/**
 * Whether a content `fields` value holds an image or picked record rather
 * than text. Tokens are read the way `CmsService` reads references
 * (`|`-joined, trimmed), so ordinary prose is not mistaken for one.
 */
export function containsReference(value: string): boolean {
  return value.split('|').some((token) => isReference(token.trim()));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fieldProblem(
  path: string,
  rule: TranslationFieldRule,
  value: unknown,
): string | null {
  switch (rule.kind) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (rule.maxLength !== undefined && value.length > rule.maxLength) {
        return `${path} must be at most ${rule.maxLength} characters`;
      }
      return null;
    case 'stringList':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? null
        : `${path} must be an array of strings`;
    case 'textFields':
      if (!isPlainObject(value)) return `${path} must be an object`;
      for (const [key, entry] of Object.entries(value)) {
        if (typeof entry !== 'string') {
          return `${path}.${key} must be a string`;
        }
        // Images and picked products/FAQs are shared by every language, and
        // the media/record delete guards only scan the English `fields` — a
        // reference that lived only in a translation would dangle after its
        // target was deleted.
        if (containsReference(entry)) {
          return `${path}.${key} must be translated text; images and picked records are shared across languages`;
        }
      }
      return null;
    case 'specList':
      if (!Array.isArray(value)) return `${path} must be an array`;
      for (const [index, spec] of value.entries()) {
        if (
          !isPlainObject(spec) ||
          typeof spec.id !== 'string' ||
          (spec.label !== undefined && typeof spec.label !== 'string') ||
          (spec.value !== undefined && typeof spec.value !== 'string') ||
          Object.keys(spec).some((k) => !['id', 'label', 'value'].includes(k))
        ) {
          return `${path}[${index}] must be { id, label?, value } with string values`;
        }
      }
      return null;
  }
}

/**
 * Why `value` is not a valid `translations` map for `schema`, or `null` when
 * it is: `{ km?: {...}, zh?: {...} }`, each holding only the schema's fields.
 */
export function translationsProblem(
  value: unknown,
  schema: TranslationSchema,
  property = 'translations',
): string | null {
  if (!isPlainObject(value)) return `${property} must be an object`;

  for (const [locale, overlay] of Object.entries(value)) {
    if (!(TRANSLATION_LOCALES as readonly string[]).includes(locale)) {
      return `${property} only accepts the locales ${TRANSLATION_LOCALES.join(', ')} (English lives in the record's own fields)`;
    }
    if (!isPlainObject(overlay)) {
      return `${property}.${locale} must be an object`;
    }
    for (const [field, fieldValue] of Object.entries(overlay)) {
      const rule = schema[field];
      if (!rule) {
        return `${property}.${locale}.${field} is not a translatable field`;
      }
      const problem = fieldProblem(
        `${property}.${locale}.${field}`,
        rule,
        fieldValue,
      );
      if (problem) return problem;
    }
  }
  return null;
}

@ValidatorConstraint({ name: 'isCmsTranslations', async: false })
class IsCmsTranslationsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    const [schema] = args.constraints as [TranslationSchema];
    return translationsProblem(value, schema, args.property) === null;
  }

  defaultMessage(args: ValidationArguments): string {
    const [schema] = args.constraints as [TranslationSchema];
    return (
      translationsProblem(args.value, schema, args.property) ??
      `${args.property} is invalid`
    );
  }
}

/**
 * Validates a CMS record's `translations` map against the fields that record
 * type allows to be translated — see the `*_TRANSLATION_SCHEMA` constants.
 */
export function IsCmsTranslations(
  schema: TranslationSchema,
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isCmsTranslations',
      target: object.constructor,
      propertyName,
      constraints: [schema],
      options: validationOptions,
      validator: IsCmsTranslationsConstraint,
    });
  };
}
