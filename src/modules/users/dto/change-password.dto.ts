import { IsString, IsNotEmpty } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ChangePasswordDto {
  /** Current account password for verification */
  @ApiProperty({
    description: 'Current account password for verification',
    example: 'CurrentPass123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'Current password is required' })
  currentPassword: string;

  /** New password (validated against authentication settings) */
  @ApiProperty({
    description: 'New password (validated against authentication settings)',
    example: 'NewPass123!',
  })
  @IsString()
  @IsNotEmpty({ message: 'New password is required' })
  newPassword: string;
}
