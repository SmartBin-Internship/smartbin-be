import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { UserService } from '../users/users.service';
import { UserRole } from '../users/entities/user.entity';

jest.mock('bcrypt');

describe('AuthService', () => {
  let service: AuthService;
  let userService: {
    findByEmail: jest.Mock;
    recordLoginEvent: jest.Mock;
  };
  let jwtService: {
    signAsync: jest.Mock;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    userService = {
      findByEmail: jest.fn(),
      recordLoginEvent: jest.fn().mockResolvedValue(undefined),
    };

    jwtService = {
      signAsync: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserService, useValue: userService },
        { provide: JwtService, useValue: jwtService },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('login', () => {
    const loginDto = { email: 'test@example.com', password: 'password123' };
    const mockUser = {
      id: 'user-uuid-1',
      name: 'John Doe',
      email: 'test@example.com',
      passwordHash: '$2b$10$hashedpassword',
      role: UserRole.SUPER_ADMIN,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('should successfully log in and return token with user data', async () => {
      userService.findByEmail.mockResolvedValue(mockUser as any);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      jwtService.signAsync.mockResolvedValue('mocked-jwt-token');

      const result = await service.login(loginDto);

      expect(result).toEqual({
        accessToken: 'mocked-jwt-token',
        user: {
          id: mockUser.id,
          name: mockUser.name,
          email: mockUser.email,
          role: mockUser.role,
          district: null,
          avatar_url: null,
          phone: null,
        },
      });
      expect(userService.findByEmail).toHaveBeenCalledWith('test@example.com');
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        sub: mockUser.id,
        email: mockUser.email,
        role: mockUser.role,
        district: null,
      });
    });

    it('should throw UnauthorizedException if user not found', async () => {
      userService.findByEmail.mockResolvedValue(null);

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException if account is inactive', async () => {
      userService.findByEmail.mockResolvedValue({
        ...mockUser,
        isActive: false,
      } as any);

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException if password does not match', async () => {
      userService.findByEmail.mockResolvedValue(mockUser as any);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(service.login(loginDto)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('login with SystemSettingsService', () => {
    let serviceWithSettings: AuthService;
    let mockSettingsService: {
      isAccountLocked: jest.Mock;
      recordFailedLogin: jest.Mock;
      resetFailedLogins: jest.Mock;
      getAuthenticationSettings: jest.Mock;
    };

    const loginDto = { email: 'admin@example.com', password: 'secretpassword' };
    const mockUser = {
      id: 'admin-1',
      name: 'Admin',
      email: 'admin@example.com',
      passwordHash: '$2b$10$hashed',
      role: UserRole.SUPER_ADMIN,
      isActive: true,
      district: null,
    };

    beforeEach(async () => {
      mockSettingsService = {
        isAccountLocked: jest.fn().mockResolvedValue({ isLocked: false }),
        recordFailedLogin: jest
          .fn()
          .mockResolvedValue({ isLocked: false, attempts: 1 }),
        resetFailedLogins: jest.fn().mockResolvedValue(undefined),
        getAuthenticationSettings: jest.fn().mockResolvedValue({
          sessionTimeoutMinutes: 60,
          maxLoginAttempts: 3,
          lockoutDurationMinutes: 15,
        }),
      };

      const module: TestingModule = await Test.createTestingModule({
        providers: [
          AuthService,
          { provide: UserService, useValue: userService },
          { provide: JwtService, useValue: jwtService },
          { provide: 'SystemSettingsService', useValue: mockSettingsService },
        ],
      })
        .overrideProvider(AuthService)
        .useFactory({
          factory: () =>
            new AuthService(
              userService as any,
              jwtService as any,
              mockSettingsService as any,
            ),
        })
        .compile();

      serviceWithSettings = module.get<AuthService>(AuthService);
    });

    it('should reject login if account is locked and record the failed attempt', async () => {
      mockSettingsService.isAccountLocked.mockResolvedValue({
        isLocked: true,
        remainingMinutes: 12,
      });
      userService.findByEmail.mockResolvedValue(mockUser as any);

      await expect(serviceWithSettings.login(loginDto)).rejects.toThrow(
        /Account is temporarily locked/,
      );
      // The lookup only feeds login history — no password check, no token.
      expect(userService.recordLoginEvent).toHaveBeenCalledWith(
        expect.objectContaining({ userId: mockUser.id, success: false }),
      );
      expect(bcrypt.compare).not.toHaveBeenCalled();
      expect(jwtService.signAsync).not.toHaveBeenCalled();
    });

    it('should record failed attempt when password does not match and report lockout if threshold reached', async () => {
      userService.findByEmail.mockResolvedValue(mockUser as any);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      mockSettingsService.recordFailedLogin.mockResolvedValue({
        isLocked: true,
        attempts: 3,
        remainingMinutes: 15,
      });

      await expect(serviceWithSettings.login(loginDto)).rejects.toThrow(
        /Account is temporarily locked/,
      );
      expect(mockSettingsService.recordFailedLogin).toHaveBeenCalledWith(
        'admin@example.com',
      );
    });

    it('should reset failed logins on success and apply session timeout', async () => {
      userService.findByEmail.mockResolvedValue(mockUser as any);
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      jwtService.signAsync.mockResolvedValue('token-123');

      const result = await serviceWithSettings.login(loginDto);
      expect(result.accessToken).toBe('token-123');
      expect(mockSettingsService.resetFailedLogins).toHaveBeenCalledWith(
        'admin@example.com',
      );
      expect(jwtService.signAsync).toHaveBeenCalledWith(
        {
          sub: mockUser.id,
          email: mockUser.email,
          role: mockUser.role,
          district: null,
        },
        { expiresIn: 3600 },
      );
    });

    it('should forward clientIp to isAccountLocked and recordFailedLogin for per-source isolation', async () => {
      const clientIp = '203.0.113.50';
      userService.findByEmail.mockResolvedValue(mockUser as any);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);
      mockSettingsService.recordFailedLogin.mockResolvedValue({
        isLocked: false,
        attempts: 2,
        delayMs: 300,
      });

      await expect(
        serviceWithSettings.login(loginDto, clientIp),
      ).rejects.toThrow(UnauthorizedException);

      expect(mockSettingsService.isAccountLocked).toHaveBeenCalledWith(
        'admin@example.com',
        clientIp,
      );
      expect(mockSettingsService.recordFailedLogin).toHaveBeenCalledWith(
        'admin@example.com',
        clientIp,
      );
    });

    it('should include recovery path in lockout exception message', async () => {
      mockSettingsService.isAccountLocked.mockResolvedValue({
        isLocked: true,
        remainingMinutes: 10,
      });

      await expect(
        serviceWithSettings.login(loginDto, '198.51.100.1'),
      ).rejects.toThrow(/contact an administrator to reset your password/);
    });

    it('should handle failed login for 255-character email from IPv6 address without error and return UnauthorizedException', async () => {
      const maxEmail =
        'a'.repeat(64) +
        '@' +
        'b'.repeat(61) +
        '.' +
        'c'.repeat(61) +
        '.' +
        'd'.repeat(61) +
        '.info';
      const ipv6 = '2001:0db8:85a3:0000:0000:8a2e:0370:7334';
      const maxEmailDto = { email: maxEmail, password: 'wrongpassword' };

      expect(maxEmail.length).toBe(255);
      expect(ipv6.length).toBe(39);

      userService.findByEmail.mockResolvedValue(null);
      mockSettingsService.recordFailedLogin.mockResolvedValue({
        isLocked: false,
        attempts: 1,
        delayMs: 0,
      });

      await expect(
        serviceWithSettings.login(maxEmailDto, ipv6),
      ).rejects.toThrow(UnauthorizedException);

      expect(mockSettingsService.isAccountLocked).toHaveBeenCalledWith(
        maxEmail,
        ipv6,
      );
      expect(mockSettingsService.recordFailedLogin).toHaveBeenCalledWith(
        maxEmail,
        ipv6,
      );
    });
  });
});
