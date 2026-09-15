import { IsEmail, IsString, IsNotEmpty, MaxLength } from 'class-validator';

export class LoginDto {
  /**
   * Email address used for login authentication
   * @example owner@test.com
   */
  @IsEmail({ ignore_max_length: true }, { message: 'Invalid email format' })
  @IsNotEmpty({ message: 'Email is required' })
  @MaxLength(255, { message: 'Email cannot exceed 255 characters' })
  email: string;

  /**
   * Account password for verification
   * @example OwnerPass123!
   */
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  password: string;
}
