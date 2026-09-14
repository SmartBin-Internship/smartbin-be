import { Body, Controller, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import { LoginRateLimiterGuard } from './guards/login-rate-limiter.guard';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Authenticate owner and receive JWT token
   * Response envelope wraps { accessToken: string } payload
   */
  @Post('login')
  @UseGuards(LoginRateLimiterGuard)
  async login(@Body() loginDto: LoginDto, @Req() req?: Request) {
    const clientIp = req
      ? req.ip || req.socket?.remoteAddress || 'unknown-ip'
      : undefined;
    return clientIp
      ? this.authService.login(loginDto, clientIp)
      : this.authService.login(loginDto);
  }
}
