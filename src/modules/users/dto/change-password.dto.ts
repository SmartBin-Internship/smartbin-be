import { IsString, IsNotEmpty, MinLength, Matches } from 'class-validator';

export class ChangePasswordDto {
  /** Current account password for verification */
  @IsString()
  @IsNotEmpty({ message: 'Current password is required' })
  currentPassword: string;

  /** New password (min 8 chars, uppercase + lowercase + number) */
  @IsString()
  @MinLength(8, { message: 'New password must be at least 8 characters long' })
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, {
    message: 'Password must contain uppercase, lowercase, and number',
  })
  newPassword: string;
}
