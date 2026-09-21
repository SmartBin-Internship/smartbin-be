import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'isNonEmptyBatch', async: false })
class IsNonEmptyBatchConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments): boolean {
    return args.constraints.some((property: string) => {
      const list = (args.object as Record<string, unknown>)[property];
      return Array.isArray(list) && list.length > 0;
    });
  }

  defaultMessage(args: ValidationArguments): string {
    return `at least one of ${(args.constraints as string[]).join(', ')} must contain an item`;
  }
}

/**
 * Validates that at least one of the named sibling array properties is
 * non-empty.
 *
 * `BatchUpdateCmsContentDto` carries two optional lists (`creates` and
 * `items`) and a save may legitimately use either, or both — but a body with
 * neither is a client bug, and opening a transaction for it would return an
 * empty success that looks like the save landed. `@ArrayMinSize` can't express
 * "one or the other", and `@ValidateIf` would disable the property's own
 * nested validation whenever the sibling is populated, so this checks the
 * pair as a whole.
 */
export function IsNonEmptyBatch(
  siblingProperties: string[],
  validationOptions?: ValidationOptions,
) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isNonEmptyBatch',
      target: object.constructor,
      propertyName,
      constraints: siblingProperties,
      options: validationOptions,
      validator: IsNonEmptyBatchConstraint,
    });
  };
}
