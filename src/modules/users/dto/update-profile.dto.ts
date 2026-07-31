import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  IsUrl,
  IsPhoneNumber,
} from 'class-validator';

export class UpdateProfileDto {
  /** Full name of the account holder @example David  */
  @IsOptional()
  @IsString()
  @MaxLength(100, { message: 'Name cannot exceed 100 characters' })
  name?: string;

  /** Email address used for login @example david.chork@smartbin.com */
  @IsOptional()
  @IsEmail({}, { message: 'Invalid email format' })
  @MaxLength(255, { message: 'Email cannot exceed 255 characters' })
  email?: string;

  /** Profile avatar image URL (S3/Cloudinary) @example https://cdn.smartbin.com/avatars/david.jpg */
  @IsOptional()
  @IsUrl({}, { message: 'Invalid avatar URL format' })
  @MaxLength(500, { message: 'Avatar URL cannot exceed 500 characters' })
  avatar_url?: string | null;

  /** Contact phone number (international format) @example +855-12-345-678 */
  @IsOptional()
  @MaxLength(20, { message: 'Phone number cannot exceed 20 characters' })
  @IsPhoneNumber(undefined, {
    message: 'Invalid phone number. Use international format.',
  })
  phone?: string | null;
}
