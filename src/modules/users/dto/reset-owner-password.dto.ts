import { IsNotEmpty, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ResetOwnerPasswordDto {
  /** New password set by Super Admin @example NewSecret123! */
  @ApiProperty({
    description:
      'New password set by Super Admin (validated against authentication settings)',
    example: 'NewSecret123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'New password is required' })
  newPassword: string;
}
