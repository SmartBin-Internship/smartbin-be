import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WebsocketGateway } from './websocket.gateway';
import { WebsocketService } from './websocket.service';
import { User, UserRole } from '../users/entities/user.entity';
import { Socket } from 'socket.io';

describe('WebsocketGateway', () => {
  let gateway: WebsocketGateway;
  let mockUserRepo: { findOne: jest.Mock };
  let mockJwtService: { verify: jest.Mock };
  let mockConfigService: { get: jest.Mock };
  let mockWsService: { setServer: jest.Mock };
  let mockSocket: {
    id: string;
    handshake: {
      auth?: Record<string, unknown>;
      headers?: Record<string, string>;
    };
    join: jest.Mock;
    disconnect: jest.Mock;
    emit: jest.Mock;
    data?: Record<string, unknown>;
  };

  beforeEach(async () => {
    mockUserRepo = {
      findOne: jest.fn(),
    };
    mockJwtService = {
      verify: jest.fn(),
    };
    mockConfigService = {
      get: jest.fn().mockReturnValue('test-jwt-secret'),
    };
    mockWsService = {
      setServer: jest.fn(),
    };
    mockSocket = {
      id: 'socket-123',
      handshake: {
        auth: { token: 'valid-jwt-token' },
      },
      join: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
      emit: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebsocketGateway,
        { provide: getRepositoryToken(User), useValue: mockUserRepo },
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: WebsocketService, useValue: mockWsService },
      ],
    }).compile();

    gateway = module.get<WebsocketGateway>(WebsocketGateway);
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  describe('afterInit', () => {
    it('should set the server on the websocket service', () => {
      const dummyServer = {} as any;
      gateway.afterInit(dummyServer);
      expect(mockWsService.setServer).toHaveBeenCalledWith(dummyServer);
    });
  });

  describe('handleConnection', () => {
    it('should reject connection when no token is provided', async () => {
      const client = {
        id: 'no-token-socket',
        handshake: {},
        disconnect: jest.fn(),
      } as unknown as Socket;

      await gateway.handleConnection(client);

      expect(client.disconnect).toHaveBeenCalledWith(true);
      expect(mockUserRepo.findOne).not.toHaveBeenCalled();
    });

    it('should reject connection when token verification throws', async () => {
      mockJwtService.verify.mockImplementationOnce(() => {
        throw new Error('invalid token');
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.disconnect).toHaveBeenCalledWith(true);
    });

    it('should reject connection when token has no userId or sub', async () => {
      mockJwtService.verify.mockReturnValueOnce({});

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.disconnect).toHaveBeenCalledWith(true);
    });

    it('should reject connection when user does not exist or is inactive', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'user-inactive' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'user-inactive',
        isActive: false,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.disconnect).toHaveBeenCalledWith(true);
    });

    it('SUPER_ADMIN: should join super-admins, admins, and role:super_admin, but NOT district rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'superadmin-1' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'superadmin-1',
        role: UserRole.SUPER_ADMIN,
        email: 'super@smartbin.com',
        district: 'Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('user:superadmin-1');
      expect(mockSocket.join).toHaveBeenCalledWith('owner:superadmin-1');
      expect(mockSocket.join).toHaveBeenCalledWith('role:super_admin');
      expect(mockSocket.join).toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).toHaveBeenCalledWith('admins');

      // Crucial: Super Admin must NOT join district room to prevent duplicate event delivery
      expect(mockSocket.join).not.toHaveBeenCalledWith('district:daun penh');

      expect(mockSocket.emit).toHaveBeenCalledWith('connected', {
        userId: 'superadmin-1',
        ok: true,
      });
      expect(mockSocket.disconnect).not.toHaveBeenCalled();
    });

    it('SUB_ADMIN: should join matching district room, but NEVER super-admins or admins rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'subadmin-dp' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'subadmin-dp',
        role: UserRole.SUB_ADMIN,
        email: 'subadmin@daunpenh.gov',
        district: 'Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('user:subadmin-dp');
      expect(mockSocket.join).toHaveBeenCalledWith('owner:subadmin-dp');
      expect(mockSocket.join).toHaveBeenCalledWith('role:sub_admin');
      expect(mockSocket.join).toHaveBeenCalledWith('district:daun penh');

      // Finding 1 Core Fix: Sub-Admin must NEVER join super-admins or admins room
      expect(mockSocket.join).not.toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');

      expect(mockSocket.emit).toHaveBeenCalledWith('connected', {
        userId: 'subadmin-dp',
        ok: true,
      });
    });

    it('SUB_ADMIN with non-canonical alias (Khan Daun Penh) should join canonical and raw district rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'subadmin-kdp' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'subadmin-kdp',
        role: UserRole.SUB_ADMIN,
        email: 'subadmin@khan.gov',
        district: 'Khan Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('district:daun penh');
      expect(mockSocket.join).toHaveBeenCalledWith('district:khan daun penh');
      expect(mockSocket.join).not.toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');
    });

    it('OWNER: should join user, owner, and role rooms, but NEVER super-admins, admins, or district rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'owner-1' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'owner-1',
        role: UserRole.OWNER,
        email: 'owner@gmail.com',
        district: 'Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('user:owner-1');
      expect(mockSocket.join).toHaveBeenCalledWith('owner:owner-1');
      expect(mockSocket.join).toHaveBeenCalledWith('role:owner');

      // Owners must not join admin rooms or broad district rooms (they only receive their own bins)
      expect(mockSocket.join).not.toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('district:daun penh');
    });

    it('COLLECTOR: should join user, owner, and role rooms, but NEVER district rooms or admin rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'collector-1' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'collector-1',
        role: UserRole.COLLECTOR,
        email: 'collector@smartbin.com',
        district: 'Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('user:collector-1');
      expect(mockSocket.join).toHaveBeenCalledWith('owner:collector-1');
      expect(mockSocket.join).toHaveBeenCalledWith('role:collector');

      // Collectors must not join broad district rooms or admin rooms to prevent telemetry/alert data leakage
      expect(mockSocket.join).not.toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('district:daun penh');
    });

    it('TECHNICIAN: should join matching district room, but NEVER super-admins or admins rooms', async () => {
      mockJwtService.verify.mockReturnValueOnce({ sub: 'tech-1' });
      mockUserRepo.findOne.mockResolvedValueOnce({
        id: 'tech-1',
        role: UserRole.TECHNICIAN,
        email: 'tech@smartbin.com',
        district: 'Daun Penh',
        isActive: true,
      });

      await gateway.handleConnection(mockSocket as unknown as Socket);

      expect(mockSocket.join).toHaveBeenCalledWith('user:tech-1');
      expect(mockSocket.join).toHaveBeenCalledWith('owner:tech-1');
      expect(mockSocket.join).toHaveBeenCalledWith('role:technician');
      expect(mockSocket.join).toHaveBeenCalledWith('district:daun penh');
      expect(mockSocket.join).not.toHaveBeenCalledWith('super-admins');
      expect(mockSocket.join).not.toHaveBeenCalledWith('admins');
    });
  });

  describe('handleDisconnect', () => {
    it('should log disconnect gracefully without throwing', () => {
      expect(() =>
        gateway.handleDisconnect({ id: 'sock-1' } as Socket),
      ).not.toThrow();
    });
  });
});
