import { validate } from 'class-validator';
import {
  IsStrongPassword,
  IsStrongPasswordConstraint,
} from './is-password.validator';

class PasswordHolder {
  @IsStrongPassword()
  password!: unknown;
}

describe('IsStrongPasswordConstraint', () => {
  const constraint = new IsStrongPasswordConstraint();

  it('accepts a password with every required character class', () => {
    expect(constraint.validate('Str0ng!pw')).toBe(true);
  });

  it.each([
    ['too short', 'S0!a'],
    ['no uppercase', 'str0ng!pw'],
    ['no lowercase', 'STR0NG!PW'],
    ['no number', 'Strong!pw'],
    ['no special character', 'Str0ngpw1'],
  ])('rejects a password with %s', (_case, password) => {
    expect(constraint.validate(password)).toBe(false);
  });

  it('rejects non-string values', () => {
    expect(constraint.validate(12345678 as unknown as string)).toBe(false);
  });

  it('describes the policy in its default message', () => {
    expect(constraint.defaultMessage()).toMatch(/at least 8 characters/);
  });
});

describe('@IsStrongPassword', () => {
  it('registers the constraint on the decorated property', async () => {
    const weak = Object.assign(new PasswordHolder(), { password: 'weak' });
    const strong = Object.assign(new PasswordHolder(), {
      password: 'Str0ng!pw',
    });

    const [error] = await validate(weak);
    expect(error.property).toBe('password');
    expect(await validate(strong)).toHaveLength(0);
  });
});
