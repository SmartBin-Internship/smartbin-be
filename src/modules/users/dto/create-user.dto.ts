import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserRole } from '../entities/user.entity';

export class CreateUserDto {
  /** Full name of the account holder @example David */
  @ApiProperty({ example: 'David Kim', description: 'Full name of user' })
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  name: string;

  /** Email address used for login @example daunpenh.admin@smartbin.gov */
  @ApiProperty({
    example: 'daunpenh.admin@smartbin.gov',
    description: 'Email address for login',
  })
  @IsEmail({}, { message: 'Invalid email format' })
  email: string;

  /** Password (min 8 chars, uppercase + lowercase + number) @example SecurePass123! */
  @ApiProperty({
    example: 'SecurePass123!',
    description: 'Password (min 8 chars, uppercase + lowercase + number)',
  })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, {
    message: 'Password must contain uppercase, lowercase, and number',
  })
  password: string;

  /** User role (provisioned by Super Admin) @example sub_admin */
  @ApiProperty({
    enum: UserRole,
    example: UserRole.SUB_ADMIN,
    description: 'Role: super_admin, sub_admin, owner, collector, technician',
  })
  @IsEnum(UserRole, { message: 'Invalid role' })
  role: UserRole;

  @ApiPropertyOptional({
    example: '+85512345678',
    description: 'Contact phone number',
  })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({
    example: 'https://example.com/avatar.png',
    description: 'Avatar image URL',
  })
  @IsOptional()
  @IsString()
  avatar_url?: string;

  @ApiPropertyOptional({
    example: 'Daun Penh Sector 1',
    description: 'Location or assigned office description',
  })
  @IsOptional()
  @IsString()
  location?: string;

  /** Assigned municipal district jurisdiction (required for Sub-Admin) @example Daun Penh */
  @ApiPropertyOptional({
    example: 'Daun Penh',
    description:
      'Assigned municipal district jurisdiction (required for Sub-Admin)',
  })
  @IsOptional()
  @IsString()
  district?: string;
}
