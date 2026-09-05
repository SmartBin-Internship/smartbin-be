import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy, JwtPayload } from './jwt.strategy';
import { UserService } from '../../users/users.service';
import { UserRole } from '../../users/entities/user.entity';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  let userService: {
    findOne: jest.Mock;
  };

  beforeEach(async () => {
    userService = {
      findOne: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn().mockReturnValue('test-secret-key-1234567890'),
          },
        },
        {
          provide: UserService,
          useValue: userService,
        },
      ],
    }).compile();

    strategy = module.get<JwtStrategy>(JwtStrategy);
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('validate', () => {
    const payload: JwtPayload = {
      sub: 'user-uuid-1',
      email: 'user@example.com',
      role: UserRole.SUPER_ADMIN,
    };

    it('should return validated user object when user exists and isActive is true', async () => {
      userService.findOne.mockResolvedValue({
        id: 'user-uuid-1',
        isActive: true,
      } as any);

      const result = await strategy.validate(payload);
      expect(result).toEqual({
        userId: 'user-uuid-1',
        email: 'user@example.com',
        role: UserRole.SUPER_ADMIN,
        district: null,
      });
      expect(userService.findOne).toHaveBeenCalledWith('user-uuid-1');
    });

    it('should throw UnauthorizedException when user does not exist', async () => {
      userService.findOne.mockResolvedValue(null as any);

      await expect(strategy.validate(payload)).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('should throw UnauthorizedException when user is inactive', async () => {
      userService.findOne.mockResolvedValue({
        id: 'user-uuid-1',
        isActive: false,
      } as any);

      await expect(strategy.validate(payload)).rejects.toThrow(
        UnauthorizedException,
      );
    });
  });
});
