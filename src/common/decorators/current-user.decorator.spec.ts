import { ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { CurrentUser, UserPayload } from './current-user.decorator';

/**
 * `createParamDecorator` hides the factory behind route-args metadata, so we
 * reconstruct it the same way Nest's own tests do.
 */
const getFactory = () => {
  class Probe {
    handler(
      @CurrentUser() _user: unknown,
      @CurrentUser('email') _email: unknown,
    ) {}
  }

  const meta = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    Probe,
    'handler',
  ) as Record<
    string,
    { factory: (data: unknown, ctx: ExecutionContext) => unknown }
  >;

  return Object.values(meta)[0].factory;
};

describe('CurrentUser decorator', () => {
  const factory = getFactory();

  const ctxWith = (user: UserPayload | undefined): ExecutionContext =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user }) }),
    }) as unknown as ExecutionContext;

  const user: UserPayload = {
    userId: 'u1',
    email: 'u1@smartbin.io',
    role: 'owner',
  };

  it('returns the whole user when no field is requested', () => {
    expect(factory(undefined, ctxWith(user))).toEqual(user);
  });

  it('returns a single field when one is requested', () => {
    expect(factory('email', ctxWith(user))).toBe('u1@smartbin.io');
  });

  it('returns the (undefined) user when a field is requested but nobody is authenticated', () => {
    expect(factory('email', ctxWith(undefined))).toBeUndefined();
  });
});
