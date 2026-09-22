import { Injectable, UnauthorizedException, Optional } from '@nestjs/common';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';

import { UserService } from '../users/users.service';
import { LoginDto } from './dto/login.dto';
import { SystemSettingsService } from '../system-settings/system-settings.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UserService,
    private readonly jwtService: JwtService,
    @Optional()
    private readonly settingsService?: SystemSettingsService,
  ) {}

  async login(dto: LoginDto, clientIp?: string) {
    // Normalize email
    const email = dto.email.trim().toLowerCase();

    // Check account lockout status for this source if settings service is available.
    // Stricter per-source control ensures an attacker cannot lock out a legitimate user.
    if (this.settingsService) {
      const lockStatus = clientIp
        ? await this.settingsService.isAccountLocked(email, clientIp)
        : await this.settingsService.isAccountLocked(email);
      if (lockStatus.isLocked) {
        throw new UnauthorizedException(
          `Account is temporarily locked due to too many failed login attempts. Please try again after ${lockStatus.remainingMinutes} minute(s), or contact an administrator to reset your password.`,
        );
      }
    }

    // Find user
    const user = await this.usersService.findByEmail(email);

    if (!user) {
      if (this.settingsService) {
        const result = clientIp
          ? await this.settingsService.recordFailedLogin(email, clientIp)
          : await this.settingsService.recordFailedLogin(email);
        if (result.delayMs && result.delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, result.delayMs));
        }
        if (result.isLocked) {
          throw new UnauthorizedException(
            `Account is temporarily locked due to too many failed login attempts. Please try again after ${result.remainingMinutes} minute(s), or contact an administrator to reset your password.`,
          );
        }
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    // Check if user is active
    if (!user.isActive) {
      throw new UnauthorizedException('Your account has been disabled');
    }

    // Compare password
    const isPasswordMatch = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!isPasswordMatch) {
      if (this.settingsService) {
        const result = clientIp
          ? await this.settingsService.recordFailedLogin(email, clientIp)
          : await this.settingsService.recordFailedLogin(email);
        // Progressive delay to slow down brute force attacks without hard-locking the account globally
        if (result.delayMs && result.delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, result.delayMs));
        }
        if (result.isLocked) {
          throw new UnauthorizedException(
            `Account is temporarily locked due to too many failed login attempts. Please try again after ${result.remainingMinutes} minute(s), or contact an administrator to reset your password.`,
          );
        }
      }
      throw new UnauthorizedException('Invalid email or password');
    }

    // Successful login: reset failed attempt counter across all sources for this account
    await this.settingsService?.resetFailedLogins(email);

    // JWT Payload
    const userDistrict = user.district || user.location || null;
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      district: userDistrict,
    };

    // Generate Access Token with dynamic session timeout if configured
    let signOptions: JwtSignOptions | undefined = undefined;
    if (this.settingsService) {
      const authSettings =
        await this.settingsService.getAuthenticationSettings();
      if (authSettings.sessionTimeoutMinutes) {
        signOptions = {
          expiresIn: authSettings.sessionTimeoutMinutes * 60,
        };
      }
    }

    const accessToken = signOptions
      ? await this.jwtService.signAsync(payload, signOptions)
      : await this.jwtService.signAsync(payload);

    return {
      accessToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        district: userDistrict,
        avatar_url: user.avatar_url ?? null,
        phone: user.phone ?? null,
      },
    };
  }
}
