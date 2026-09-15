import { IsInt, IsOptional, IsBoolean, Min, Max } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class AuthenticationSettingsDto {
  @ApiPropertyOptional({
    description: 'Minimum length required for passwords',
    example: 8,
    minimum: 6,
    maximum: 32,
  })
  @IsOptional()
  @IsInt()
  @Min(6)
  @Max(32)
  passwordMinLength?: number;

  @ApiPropertyOptional({
    description: 'Whether passwords must contain at least one uppercase letter',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  requireUppercase?: boolean;

  @ApiPropertyOptional({
    description: 'Whether passwords must contain at least one lowercase letter',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  requireLowercase?: boolean;

  @ApiPropertyOptional({
    description: 'Whether passwords must contain at least one numeric digit',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  requireNumbers?: boolean;

  @ApiPropertyOptional({
    description:
      'Whether passwords must contain at least one special character',
    example: false,
  })
  @IsOptional()
  @IsBoolean()
  requireSpecialCharacters?: boolean;

  @ApiPropertyOptional({
    description: 'Maximum consecutive failed login attempts before lockout',
    example: 5,
    minimum: 3,
    maximum: 20,
  })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(20)
  maxLoginAttempts?: number;

  @ApiPropertyOptional({
    description: 'Account lockout duration in minutes',
    example: 15,
    minimum: 5,
    maximum: 1440,
  })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  lockoutDurationMinutes?: number;

  @ApiPropertyOptional({
    description: 'Inactivity session timeout in minutes for admin back-office',
    example: 120,
    minimum: 15,
    maximum: 10080,
  })
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(10080)
  sessionTimeoutMinutes?: number;
}
