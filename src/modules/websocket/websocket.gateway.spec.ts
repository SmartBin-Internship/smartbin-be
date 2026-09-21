import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Server, Socket } from 'socket.io';
import { WebsocketGateway } from './websocket.gateway';
import { WebsocketService } from './websocket.service';
import { User, UserRole } from '../users/entities/user.entity';

describe('WebsocketGateway', () => {
  let gateway: WebsocketGateway;

  const wsService = {
    setServer: jest.fn(),
  };

  const jwtService = {
    verify: jest.fn(),
  };

  const config = {
    get: jest.fn(),
  };

  const userRepository = {
    findOne: jest.fn(),
  };

  const activeUser = {
    id: 'user-1',
    role: UserRole.OWNER,
    email: 'owner@example.com',
    isActive: true,
  };

  type MockSocket = {
    id: string;
    handshake: {
      auth: Record<string, unknown>;
      headers: Record<string, unknown>;
    };
    data: Record<string, unknown>;
    disconnect: jest.Mock;
    join: jest.Mock;
    emit: jest.Mock;
  };

  const createClient = (
    handshake: Partial<MockSocket['handshake']> = {},
  ): MockSocket => ({
    id: 'socket-1',
    handshake: { auth: {}, headers: {}, ...handshake },
    data: {},
    disconnect: jest.fn(),
    join: jest.fn().mockResolvedValue(undefined),
    emit: jest.fn(),
  });

  const connect = (client: MockSocket) =>
    gateway.handleConnection(client as unknown as Socket);

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

    config.get.mockReturnValue('test-secret');
    jwtService.verify.mockReturnValue({ sub: activeUser.id });
    userRepository.findOne.mockResolvedValue(activeUser);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebsocketGateway,
        { provide: WebsocketService, useValue: wsService },
        { provide: JwtService, useValue: jwtService },
        { provide: ConfigService, useValue: config },
        { provide: getRepositoryToken(User), useValue: userRepository },
      ],
    }).compile();

    gateway = module.get<WebsocketGateway>(WebsocketGateway);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  describe('afterInit', () => {
    // The service holds no server of its own — it can only emit once the
    // gateway has handed it the one Nest created.
    it('hands the server to the websocket service', () => {
      const server = {} as Server;

      gateway.afterInit(server);

      expect(wsService.setServer).toHaveBeenCalledWith(server);
    });
  });

  describe('handleConnection', () => {
    it('authenticates a token from the handshake auth payload', async () => {
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(jwtService.verify).toHaveBeenCalledWith('auth-token', {
        secret: 'test-secret',
      });
      expect(userRepository.findOne).toHaveBeenCalledWith({
        where: { id: activeUser.id },
        select: { id: true, role: true, email: true, isActive: true },
      });
      expect(client.join).toHaveBeenCalledWith(`owner:${activeUser.id}`);
      expect(client.emit).toHaveBeenCalledWith('connected', {
        userId: activeUser.id,
        ok: true,
      });
      expect(client.data).toEqual({
        userId: activeUser.id,
        role: activeUser.role,
        email: activeUser.email,
      });
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('falls back to the Authorization header, stripping the Bearer prefix', async () => {
      const client = createClient({
        headers: { authorization: 'Bearer header-token' },
      });

      await connect(client);

      expect(jwtService.verify).toHaveBeenCalledWith('header-token', {
        secret: 'test-secret',
      });
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('accepts a payload that carries userId instead of sub', async () => {
      jwtService.verify.mockReturnValue({ userId: activeUser.id });
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(client.join).toHaveBeenCalledWith(`owner:${activeUser.id}`);
      expect(client.disconnect).not.toHaveBeenCalled();
    });

    it('disconnects a client that presents no token', async () => {
      const client = createClient();

      await connect(client);

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(jwtService.verify).not.toHaveBeenCalled();
      expect(userRepository.findOne).not.toHaveBeenCalled();
    });

    it('disconnects when the token carries no subject', async () => {
      jwtService.verify.mockReturnValue({ email: 'nobody@example.com' });
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(userRepository.findOne).not.toHaveBeenCalled();
    });

    // Mirrors the HTTP JWT strategy: a token alone is not enough, the user
    // behind it must still exist and be active.
    it('disconnects when the user no longer exists', async () => {
      userRepository.findOne.mockResolvedValue(null);
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(client.join).not.toHaveBeenCalled();
      expect(client.emit).not.toHaveBeenCalled();
    });

    it('disconnects when the user has been deactivated', async () => {
      userRepository.findOne.mockResolvedValue({
        ...activeUser,
        isActive: false,
      });
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(client.join).not.toHaveBeenCalled();
    });

    it('disconnects when the token fails verification', async () => {
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt expired');
      });
      const client = createClient({ auth: { token: 'expired-token' } });

      await expect(connect(client)).resolves.toBeUndefined();

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(client.join).not.toHaveBeenCalled();
    });

    it('falls back through the configured secret keys', async () => {
      config.get.mockImplementation((key: string) =>
        key === 'JWT_SECRET' ? 'flat-secret' : undefined,
      );
      const client = createClient({ auth: { token: 'auth-token' } });

      await connect(client);

      expect(config.get).toHaveBeenCalledWith('jwt.secret');
      expect(jwtService.verify).toHaveBeenCalledWith('auth-token', {
        secret: 'flat-secret',
      });
    });

    it('falls back to JWT_SECRET from the environment', async () => {
      config.get.mockReturnValue(undefined);
      const previous = process.env.JWT_SECRET;
      process.env.JWT_SECRET = 'env-secret';
      const client = createClient({ auth: { token: 'auth-token' } });

      try {
        await connect(client);
      } finally {
        if (previous === undefined) {
          delete process.env.JWT_SECRET;
        } else {
          process.env.JWT_SECRET = previous;
        }
      }

      expect(jwtService.verify).toHaveBeenCalledWith('auth-token', {
        secret: 'env-secret',
      });
    });
  });

  describe('handleDisconnect', () => {
    it('does not throw for a client that never authenticated', () => {
      const client = createClient();

      expect(() =>
        gateway.handleDisconnect(client as unknown as Socket),
      ).not.toThrow();
    });
  });
});
