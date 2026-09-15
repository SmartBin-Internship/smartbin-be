import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class CreateCollectorDto {
  @ApiProperty({ example: 'John Doe' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'collector@example.com' })
  @IsEmail()
  @IsNotEmpty()
  @MaxLength(255)
  email!: string;

  @ApiProperty({
    example: 'Secret123!',
    description:
      'Password for collector account (validated against authentication settings)',
  })
  @IsString()
  @IsNotEmpty({ message: 'Password is required' })
  @MaxLength(100, { message: 'Password cannot exceed 100 characters' })
  password!: string;

  @ApiProperty({ example: '+1234567890', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiProperty({ example: 'Route 01 - Daun Penh', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  location?: string;

  @ApiProperty({ example: 'Daun Penh', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string;
}
