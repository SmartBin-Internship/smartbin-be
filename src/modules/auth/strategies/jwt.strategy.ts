import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UserRole } from '../../users/entities/user.entity';
import { UserService } from '../../users/users.service';
export interface JwtPayload {
  sub: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface ValidatedUser {
  userId: string;
  name?: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export const extractJwtRobustly = (req: unknown): string | null => {
  if (!req || typeof req !== 'object') return null;
  const headers = (req as { headers?: Record<string, unknown> }).headers;
  if (!headers || typeof headers !== 'object') return null;
  const authHeader = headers.authorization ?? headers.Authorization;
  if (typeof authHeader !== 'string') return null;
  const token = authHeader.replace(/^(Bearer\s+)+/i, '').trim();
  return token || null;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly userService: UserService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        extractJwtRobustly,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: JwtPayload): Promise<ValidatedUser> {
    // Make sure 'userService' uses a lowercase 'u'
    const user = await this.userService.findOne(payload.sub);

    if (!user || !user.isActive) {
      throw new UnauthorizedException(
        'Account is deactivated or no longer exists',
      );
    }

    return {
      userId: payload.sub,
      name: user.name,
      email: payload.email,
      role: payload.role,
      district: user.district || user.location || payload.district || null,
    };
  }
}
