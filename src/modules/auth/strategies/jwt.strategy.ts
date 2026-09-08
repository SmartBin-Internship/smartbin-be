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
  email: string;
  role: UserRole;
  district?: string | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly userService: UserService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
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
      email: payload.email,
      role: payload.role,
      district: user.district || user.location || payload.district || null,
    };
  }
}
