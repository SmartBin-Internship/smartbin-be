import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  IsBoolean,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateOwnerDto {
  /** Full name of the owner @example Amina Hassan */
  @ApiPropertyOptional({
    description: 'Full name of the owner',
    example: 'Amina Hassan',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Name cannot exceed 100 characters' })
  name?: string;

  /** Email address of the owner @example amina@smartbin.com */
  @ApiPropertyOptional({
    description: 'Email address of the owner',
    example: 'amina@smartbin.com',
  })
  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255, { message: 'Email cannot exceed 255 characters' })
  email?: string;

  /** Avatar image URL @example https://cdn.smartbin.com/avatars/amina.jpg */
  @ApiPropertyOptional({
    description: 'Avatar URL',
    example: 'https://cdn.smartbin.com/avatars/amina.jpg',
  })
  @IsOptional()
  @MaxLength(500, { message: 'Avatar URL cannot exceed 500 characters' })
  avatar_url?: string | null;

  /** Contact phone number @example +1 (555) 010-201 */
  @ApiPropertyOptional({
    description: 'Contact phone number',
    example: '+1 (555) 010-201',
  })
  @IsOptional()
  @MaxLength(20, { message: 'Phone number cannot exceed 20 characters' })
  phone?: string | null;

  /** Account status (active or deactivated) @example true */
  @ApiPropertyOptional({
    description: 'Account status (active or deactivated)',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Location or district of the owner @example Daun Penh */
  @ApiPropertyOptional({
    description: 'Location or district of the owner',
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Location cannot exceed 255 characters' })
  location?: string | null;
}
