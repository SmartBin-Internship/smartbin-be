import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy, JwtPayload, extractJwtRobustly } from './jwt.strategy';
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

    it('should prefer user.district when present', async () => {
      userService.findOne.mockResolvedValue({
        id: 'user-uuid-1',
        isActive: true,
        district: 'Daun Penh',
        location: 'Chamkar Mon',
      } as any);

      const result = await strategy.validate({
        ...payload,
        district: 'Sen Sok',
      });
      expect(result.district).toBe('Daun Penh');
    });

    it('should fall back to user.location when user.district is missing', async () => {
      userService.findOne.mockResolvedValue({
        id: 'user-uuid-1',
        isActive: true,
        location: 'Chamkar Mon',
      } as any);

      const result = await strategy.validate(payload);
      expect(result.district).toBe('Chamkar Mon');
    });

    it('should fall back to payload.district when user has no district or location', async () => {
      userService.findOne.mockResolvedValue({
        id: 'user-uuid-1',
        isActive: true,
      } as any);

      const result = await strategy.validate({
        ...payload,
        district: 'Sen Sok',
      });
      expect(result.district).toBe('Sen Sok');
    });
  });

  describe('extractJwtRobustly', () => {
    it('returns null when request is missing or not an object', () => {
      expect(extractJwtRobustly(undefined)).toBeNull();
      expect(extractJwtRobustly(null)).toBeNull();
      expect(extractJwtRobustly('not-an-object')).toBeNull();
    });

    it('returns null when headers are missing or not an object', () => {
      expect(extractJwtRobustly({})).toBeNull();
      expect(extractJwtRobustly({ headers: 'nope' })).toBeNull();
      expect(extractJwtRobustly({ headers: null })).toBeNull();
    });

    it('returns null when the authorization header is not a string', () => {
      expect(extractJwtRobustly({ headers: {} })).toBeNull();
      expect(
        extractJwtRobustly({ headers: { authorization: 123 } }),
      ).toBeNull();
    });

    it('strips a single Bearer prefix', () => {
      expect(
        extractJwtRobustly({
          headers: { authorization: 'Bearer abc.def.ghi' },
        }),
      ).toBe('abc.def.ghi');
    });

    it('strips repeated/duplicated Bearer prefixes case-insensitively', () => {
      expect(
        extractJwtRobustly({
          headers: { authorization: 'bearer Bearer  token-123' },
        }),
      ).toBe('token-123');
    });

    it('accepts a capitalized Authorization header key', () => {
      expect(
        extractJwtRobustly({ headers: { Authorization: 'Bearer xyz' } }),
      ).toBe('xyz');
    });

    it('returns null when only the Bearer prefix is present', () => {
      expect(
        extractJwtRobustly({ headers: { authorization: 'Bearer   ' } }),
      ).toBeNull();
    });
  });
});
