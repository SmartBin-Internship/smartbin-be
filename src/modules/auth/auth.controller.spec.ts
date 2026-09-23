import { Test, TestingModule } from '@nestjs/testing';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('AuthController', () => {
  let controller: AuthController;
  let authService: {
    login: jest.Mock;
  };

  beforeEach(async () => {
    authService = {
      login: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compile();

    controller = module.get<AuthController>(AuthController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should call authService.login on login()', async () => {
    const loginDto = { email: 'test@example.com', password: 'password' };
    const expected = {
      accessToken: 'token',
      user: {
        id: '1',
        name: 'Admin',
        email: 'test@example.com',
        role: 'super_admin' as any,
      },
    };
    authService.login.mockResolvedValue(expected);

    const request = {
      headers: {},
      ip: undefined,
      socket: { remoteAddress: undefined },
    } as any;
    const result = await controller.login(loginDto, request);
    expect(authService.login).toHaveBeenCalledWith(loginDto, undefined, null);
    expect(result).toEqual(expected);
  });
});
