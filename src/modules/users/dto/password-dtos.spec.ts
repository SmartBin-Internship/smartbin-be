import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateUserDto } from './create-user.dto';
import { CreateOwnerDto } from './create-owner.dto';
import { ChangePasswordDto } from './change-password.dto';
import { ResetOwnerPasswordDto } from './reset-owner-password.dto';
import { CreateCollectorDto } from '../../collectors/dto/create-collector.dto';
import { UserRole } from '../entities/user.entity';

describe('Password DTOs Validation (Dynamic Policy Alignment)', () => {
  describe('CreateUserDto', () => {
    it('should accept relaxed password without hardcoded uppercase/digit constraints', async () => {
      const dto = plainToInstance(CreateUserDto, {
        name: 'David Kim',
        email: 'david@example.com',
        password: 'abcdef', // relaxed: 6 chars, lowercase only
        role: UserRole.COLLECTOR,
      });

      const errors = await validate(dto);
      const passwordErrors = errors.filter(
        (err) => err.property === 'password',
      );
      expect(passwordErrors).toHaveLength(0);
    });

    it('should reject missing or empty password', async () => {
      const dto = plainToInstance(CreateUserDto, {
        name: 'David Kim',
        email: 'david@example.com',
        password: '',
        role: UserRole.COLLECTOR,
      });

      const errors = await validate(dto);
      const passwordError = errors.find((err) => err.property === 'password');
      expect(passwordError).toBeDefined();
      expect(passwordError?.constraints).toHaveProperty('isNotEmpty');
    });
  });

  describe('CreateOwnerDto', () => {
    it('should accept relaxed password without hardcoded uppercase/digit constraints', async () => {
      const dto = plainToInstance(CreateOwnerDto, {
        name: 'Amina Hassan',
        email: 'amina@smartbin.com',
        password: 'abcdef',
      });

      const errors = await validate(dto);
      const passwordErrors = errors.filter(
        (err) => err.property === 'password',
      );
      expect(passwordErrors).toHaveLength(0);
    });

    it('should reject missing or empty password', async () => {
      const dto = plainToInstance(CreateOwnerDto, {
        name: 'Amina Hassan',
        email: 'amina@smartbin.com',
        password: '',
      });

      const errors = await validate(dto);
      const passwordError = errors.find((err) => err.property === 'password');
      expect(passwordError).toBeDefined();
      expect(passwordError?.constraints).toHaveProperty('isNotEmpty');
    });
  });

  describe('CreateCollectorDto', () => {
    it('should accept relaxed password without hardcoded uppercase/digit constraints', async () => {
      const dto = plainToInstance(CreateCollectorDto, {
        name: 'John Doe',
        email: 'collector@example.com',
        password: 'abcdef',
      });

      const errors = await validate(dto);
      const passwordErrors = errors.filter(
        (err) => err.property === 'password',
      );
      expect(passwordErrors).toHaveLength(0);
    });

    it('should reject missing or empty password', async () => {
      const dto = plainToInstance(CreateCollectorDto, {
        name: 'John Doe',
        email: 'collector@example.com',
        password: '',
      });

      const errors = await validate(dto);
      const passwordError = errors.find((err) => err.property === 'password');
      expect(passwordError).toBeDefined();
      expect(passwordError?.constraints).toHaveProperty('isNotEmpty');
    });
  });

  describe('ChangePasswordDto', () => {
    it('should accept relaxed newPassword without hardcoded uppercase/digit constraints', async () => {
      const dto = plainToInstance(ChangePasswordDto, {
        currentPassword: 'oldPassword123!',
        newPassword: 'abcdef',
      });

      const errors = await validate(dto);
      const passwordErrors = errors.filter(
        (err) => err.property === 'newPassword',
      );
      expect(passwordErrors).toHaveLength(0);
    });

    it('should reject missing or empty currentPassword and newPassword', async () => {
      const dto = plainToInstance(ChangePasswordDto, {
        currentPassword: '',
        newPassword: '',
      });

      const errors = await validate(dto);
      expect(errors.some((err) => err.property === 'currentPassword')).toBe(
        true,
      );
      expect(errors.some((err) => err.property === 'newPassword')).toBe(true);
    });
  });

  describe('ResetOwnerPasswordDto', () => {
    it('should accept relaxed newPassword without hardcoded uppercase/digit constraints', async () => {
      const dto = plainToInstance(ResetOwnerPasswordDto, {
        newPassword: 'abcdef',
      });

      const errors = await validate(dto);
      const passwordErrors = errors.filter(
        (err) => err.property === 'newPassword',
      );
      expect(passwordErrors).toHaveLength(0);
    });

    it('should reject missing or empty newPassword', async () => {
      const dto = plainToInstance(ResetOwnerPasswordDto, {
        newPassword: '',
      });

      const errors = await validate(dto);
      const passwordError = errors.find(
        (err) => err.property === 'newPassword',
      );
      expect(passwordError).toBeDefined();
      expect(passwordError?.constraints).toHaveProperty('isNotEmpty');
    });
  });
});
