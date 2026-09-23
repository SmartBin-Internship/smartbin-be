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

  async login(dto: LoginDto, clientIp?: string, userAgent?: string | null) {
    const email = dto.email.trim().toLowerCase();

    // Already locked → still log a failed attempt for known users, then reject
    if (this.settingsService) {
      const lockStatus = clientIp
        ? await this.settingsService.isAccountLocked(email, clientIp)
        : await this.settingsService.isAccountLocked(email);

      if (lockStatus.isLocked) {
        const lockedUser = await this.usersService.findByEmail(email);
        if (lockedUser) {
          try {
            await this.usersService.recordLoginEvent({
              userId: lockedUser.id,
              ipAddress: clientIp ?? null,
              userAgent: userAgent ?? null,
              success: false,
            });
          } catch {
            // never block auth on history write
          }
        }
        throw new UnauthorizedException(
          `Account is temporarily locked due to too many failed login attempts. Please try again after ${lockStatus.remainingMinutes} minute(s), or contact an administrator to reset your password.`,
        );
      }
    }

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
      // No userId → cannot insert into user_login_events (FK)
      throw new UnauthorizedException('Invalid email or password');
    }

    const userId = user.id;

    if (!user.isActive) {
      try {
        await this.usersService.recordLoginEvent({
          userId,
          ipAddress: clientIp ?? null,
          userAgent: userAgent ?? null,
          success: false,
        });
      } catch {
        // ignore
      }
      throw new UnauthorizedException('Your account has been disabled');
    }

    const isPasswordMatch = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    if (!isPasswordMatch) {
      // History first — so lockout-triggering attempt is still stored
      try {
        await this.usersService.recordLoginEvent({
          userId,
          ipAddress: clientIp ?? null,
          userAgent: userAgent ?? null,
          success: false,
        });
      } catch {
        // ignore
      }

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

    await this.settingsService?.resetFailedLogins(email);

    try {
      await this.usersService.recordLoginEvent({
        userId,
        ipAddress: clientIp ?? null,
        userAgent: userAgent ?? null,
        success: true,
      });
    } catch {
      // ignore
    }

    const userDistrict = user.district || user.location || null;
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
      district: userDistrict,
    };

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
