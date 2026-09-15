import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'isStringRecord', async: false })
class IsStringRecordConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return false;
    }
    return Object.values(value as Record<string, unknown>).every(
      (entry) => typeof entry === 'string',
    );
  }

  defaultMessage(): string {
    return '$property must be an object whose values are all strings';
  }
}

/**
 * Validates that a property is a plain object with only string values.
 *
 * CMS content's `fields` map is later fed straight into
 * `CmsService.extractMediaKeys`/`extractCandidateRecordIds`, which call
 * `.split('|')` on every value — a non-string value (e.g. `{ "hero": 1 }`,
 * which `@IsObject()` alone happily accepts) would reach that code and throw
 * an unhandled 500 instead of failing validation up front.
 */
export function IsStringRecord(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isStringRecord',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: IsStringRecordConstraint,
    });
  };
}
