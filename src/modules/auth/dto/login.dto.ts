import { IsEmail, IsString, IsNotEmpty } from 'class-validator';

export class LoginDto {
  /**
   * Email address used for login authentication
   * @example owner@test.com
   */
  @IsEmail({}, { message: 'Invalid email format' })
  @IsNotEmpty({ message: 'Email is required' })
  email: string;

  /**
   * Account password for verification
   * @example OwnerPass123!
   */
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  password: string;
}
