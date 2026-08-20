import { Reflector } from '@nestjs/core';
import { ExecutionContext } from '@nestjs/common';
import { RolesGuard } from './roles.guard';
import { UserRole } from '../../modules/users/entities/user.entity';

describe('RolesGuard', () => {
  let guard: RolesGuard;
  let reflector: jest.Mocked<Reflector>;

  beforeEach(() => {
    reflector = {
      getAllAndOverride: jest.fn(),
    } as any;
    guard = new RolesGuard(reflector);
  });

  const createMockContext = (user?: any): ExecutionContext => {
    return {
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue({ user }),
      }),
    } as any;
  };

  it('should allow access if no roles are required', () => {
    reflector.getAllAndOverride.mockReturnValue(undefined);
    const context = createMockContext();
    expect(guard.canActivate(context)).toBe(true);
  });

  it('should deny access if user is not present on request', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.SUPER_ADMIN]);
    const context = createMockContext(undefined);
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should deny access if user has no role', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.SUPER_ADMIN]);
    const context = createMockContext({ userId: 'u1' });
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should deny access if user role is not in allowed roles', () => {
    reflector.getAllAndOverride.mockReturnValue([UserRole.SUPER_ADMIN]);
    const context = createMockContext({ userId: 'u1', role: UserRole.OWNER });
    expect(guard.canActivate(context)).toBe(false);
  });

  it('should allow access if user role is in allowed roles', () => {
    reflector.getAllAndOverride.mockReturnValue([
      UserRole.SUPER_ADMIN,
      UserRole.OWNER,
    ]);
    const context = createMockContext({ userId: 'u1', role: UserRole.OWNER });
    expect(guard.canActivate(context)).toBe(true);
  });
});
