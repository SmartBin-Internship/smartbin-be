import { Body, Controller, Post } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';

/**
 * Authentication endpoints for owner login
 *
 *  All responses are wrapped by ResponseInterceptor as:
 * { success: boolean, statusCode: number, message: string, data: <T>, timestamp: string }
 */
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Authenticate owner and receive JWT token
   * Response envelope wraps { accessToken: string } payload
   */
  @Post('login')
  async login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }
}
