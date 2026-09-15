import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { LoginDto } from './login.dto';

describe('LoginDto Validation', () => {
  // Construct a valid RFC-compliant 255-character email
  // local: 64 chars, '@': 1 char, domain labels: 61 + 1 + 61 + 1 + 61 + 1 + 4 (.info) = 190 chars => Total: 255 chars
  const valid255CharEmail =
    'a'.repeat(64) +
    '@' +
    'b'.repeat(61) +
    '.' +
    'c'.repeat(61) +
    '.' +
    'd'.repeat(61) +
    '.info';

  it('should pass validation for a valid 255-character email', async () => {
    expect(valid255CharEmail.length).toBe(255);

    const dto = plainToInstance(LoginDto, {
      email: valid255CharEmail,
      password: 'StrongPassword123!',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('should reject email exceeding 255 characters with MaxLength error', async () => {
    // 256-character email: add 1 char to domain label
    const invalid256CharEmail =
      'a'.repeat(64) +
      '@' +
      'b'.repeat(61) +
      '.' +
      'c'.repeat(61) +
      '.' +
      'd'.repeat(62) +
      '.info';
    expect(invalid256CharEmail.length).toBe(256);

    const dto = plainToInstance(LoginDto, {
      email: invalid256CharEmail,
      password: 'StrongPassword123!',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    const emailError = errors.find((err) => err.property === 'email');
    expect(emailError).toBeDefined();
    expect(emailError?.constraints).toHaveProperty('maxLength');
    expect(emailError?.constraints?.maxLength).toContain(
      'Email cannot exceed 255 characters',
    );
  });

  it('should reject invalid email format', async () => {
    const dto = plainToInstance(LoginDto, {
      email: 'not-an-email',
      password: 'StrongPassword123!',
    });

    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
    const emailError = errors.find((err) => err.property === 'email');
    expect(emailError?.constraints).toHaveProperty('isEmail');
  });

  it('should reject empty email or password', async () => {
    const dto = plainToInstance(LoginDto, {
      email: '',
      password: '',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(2);
  });
});
