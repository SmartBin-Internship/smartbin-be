import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  Matches,
} from 'class-validator';
import { UserRole } from '../entities/user.entity';

export class CreateUserDto {
  /** Full name of the account holder @example David */
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  name: string;

  /** Email address used for login @example newowner@smartbin.com */
  @IsEmail({}, { message: 'Invalid email format' })
  email: string;

  /** Password (min 8 chars, uppercase + lowercase + number) @example SecurePass123! */
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, {
    message: 'Password must contain uppercase, lowercase, and number',
  })
  password: string;

  /** User role (provisioned by Admin only) @example owner */
  @IsEnum(UserRole, { message: 'Invalid role' })
  role: UserRole;

  @IsOptional()
  @IsString()
  location?: string;
}
