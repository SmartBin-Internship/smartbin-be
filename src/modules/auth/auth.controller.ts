import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LoginRateLimiterGuard } from './guards/login-rate-limiter.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Authenticate and receive JWT.
   * IP must come from req.ip (trusted-proxy), never raw X-Forwarded-For.
   */
  @Post('login')
  @UseGuards(LoginRateLimiterGuard)
  async login(@Body() loginDto: LoginDto, @Req() req: Request) {
    const clientIp = req.ip || req.socket?.remoteAddress || undefined;

    const userAgent =
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent']
        : null;

    return this.authService.login(loginDto, clientIp, userAgent);
  }
}
