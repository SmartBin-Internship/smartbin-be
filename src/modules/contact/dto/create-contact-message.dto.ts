import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * Lengths mirror the columns on `ContactMessage` and the `maxLength`
 * attributes the public form sets, so a value the form accepts is never
 * rejected by Postgres.
 */
const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateContactMessageDto {
  @ApiProperty({ maxLength: 180, example: 'visitor@example.com' })
  @Transform(trim)
  @IsEmail()
  @MaxLength(180)
  email!: string;

  @ApiProperty({ maxLength: 150, example: 'Product & pricing' })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  subject!: string;

  @ApiProperty({ minLength: 10, maxLength: 2000 })
  @Transform(trim)
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  message!: string;
}
