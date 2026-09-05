import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  IsBoolean,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateUserDto {
  /** Full name of the user account @example David Kim */
  @ApiPropertyOptional({
    description: 'Full name of user',
    example: 'David Kim',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Name cannot exceed 100 characters' })
  name?: string;

  /** Email address @example daunpenh.admin@smartbin.gov */
  @ApiPropertyOptional({
    description: 'Email address for login',
    example: 'daunpenh.admin@smartbin.gov',
  })
  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255, { message: 'Email cannot exceed 255 characters' })
  email?: string;

  /** Contact phone number @example +85512345678 */
  @ApiPropertyOptional({
    description: 'Contact phone number',
    example: '+85512345678',
  })
  @IsOptional()
  @MaxLength(20, { message: 'Phone number cannot exceed 20 characters' })
  phone?: string | null;

  /** Avatar image URL @example https://example.com/avatar.png */
  @ApiPropertyOptional({
    description: 'Avatar image URL',
    example: 'https://example.com/avatar.png',
  })
  @IsOptional()
  @MaxLength(500, { message: 'Avatar URL cannot exceed 500 characters' })
  avatar_url?: string | null;

  /** Location or assigned office description */
  @ApiPropertyOptional({
    description: 'Location or assigned office description',
    example: 'Daun Penh Sector 1',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Location cannot exceed 255 characters' })
  location?: string | null;

  /** Assigned municipal district jurisdiction @example Daun Penh */
  @ApiPropertyOptional({
    description: 'Assigned municipal district jurisdiction',
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'District cannot exceed 100 characters' })
  district?: string | null;

  /** Account status @example true */
  @ApiPropertyOptional({
    description: 'Account active status',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
