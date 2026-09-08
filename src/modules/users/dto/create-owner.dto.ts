import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  Matches,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateOwnerDto {
  /** Full name of the owner @example Amina Hassan */
  @ApiProperty({
    description: 'Full name of the owner',
    example: 'Amina Hassan',
  })
  @IsString()
  @IsNotEmpty({ message: 'Name is required' })
  @MaxLength(100, { message: 'Name cannot exceed 100 characters' })
  name: string;

  /** Email address used for login @example amina@smartbin.com */
  @ApiProperty({
    description: 'Email address of the owner',
    example: 'amina@smartbin.com',
  })
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255, { message: 'Email cannot exceed 255 characters' })
  email: string;

  /** Password (min 8 chars, uppercase + lowercase + number) @example OwnerPass123! */
  @ApiProperty({
    description: 'Initial password for owner account',
    example: 'OwnerPass123!',
  })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, {
    message: 'Password must contain uppercase, lowercase, and number',
  })
  password: string;

  /** Contact phone number (international format) @example +1 (555) 010-201 */
  @ApiPropertyOptional({
    description: 'Contact phone number',
    example: '+1 (555) 010-201',
  })
  @IsOptional()
  @MaxLength(20, { message: 'Phone number cannot exceed 20 characters' })
  phone?: string;

  /** Avatar image URL @example https://cdn.smartbin.com/avatars/amina.jpg */
  @ApiPropertyOptional({
    description: 'Avatar URL',
    example: 'https://cdn.smartbin.com/avatars/amina.jpg',
  })
  @IsOptional()
  @MaxLength(500, { message: 'Avatar URL cannot exceed 500 characters' })
  avatar_url?: string;

  /** Location or district assigned to owner @example Daun Penh */
  @ApiPropertyOptional({
    description: 'Location or district assigned to owner',
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255, { message: 'Location cannot exceed 255 characters' })
  location?: string;

  /** Assigned municipal district jurisdiction @example Daun Penh */
  @ApiPropertyOptional({
    description: 'Assigned municipal district jurisdiction',
    example: 'Daun Penh',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'District cannot exceed 100 characters' })
  district?: string;
}
