import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from './jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;
  let mockReflector: Partial<Reflector>;

  const mockExecutionContext = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
  } as unknown as ExecutionContext;

  beforeEach(() => {
    mockReflector = {
      getAllAndOverride: jest.fn(),
    };
    guard = new JwtAuthGuard(mockReflector as Reflector);
  });

  afterEach(() => jest.restoreAllMocks());

  it('should return true without checking JWT if route is marked as @Public()', () => {
    mockReflector.getAllAndOverride = jest.fn().mockReturnValue(true);

    const result = guard.canActivate(mockExecutionContext);
    expect(result).toBe(true);
    expect(mockReflector.getAllAndOverride).toHaveBeenCalledWith(
      IS_PUBLIC_KEY,
      [mockExecutionContext.getHandler(), mockExecutionContext.getClass()],
    );
  });

  it('delegates to the passport AuthGuard when the route is not public', () => {
    mockReflector.getAllAndOverride = jest.fn().mockReturnValue(undefined);
    const passportProto = Object.getPrototypeOf(
      Object.getPrototypeOf(guard),
    ) as { canActivate: () => unknown };
    const superCanActivate = jest
      .spyOn(passportProto, 'canActivate')
      .mockReturnValue('passport-result');

    const result = guard.canActivate(mockExecutionContext);

    expect(superCanActivate).toHaveBeenCalled();
    expect(result).toBe('passport-result');
  });
});
