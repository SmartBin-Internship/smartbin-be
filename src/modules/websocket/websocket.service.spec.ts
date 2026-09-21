import { WebsocketService } from './websocket.service';
import { Server } from 'socket.io';

describe('WebsocketService', () => {
  let service: WebsocketService;
  let mockServer: jest.Mocked<Partial<Server>>;
  let mockRoomEmitter: { emit: jest.Mock; to: jest.Mock };

  beforeEach(() => {
    service = new WebsocketService();
    mockRoomEmitter = {
      emit: jest.fn(),
      to: jest.fn().mockReturnThis(),
    };
    mockServer = {
      to: jest.fn().mockReturnValue(mockRoomEmitter),
      emit: jest.fn(),
    };
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('before server is set', () => {
    it('should silently no-op if server is not configured', () => {
      expect(() =>
        service.emitToSuperAdmins('test', { ok: true }),
      ).not.toThrow();
      expect(() =>
        service.emitToDistrict('Daun Penh', 'test', {}),
      ).not.toThrow();
      expect(() => service.emitToOwner('owner-1', 'test', {})).not.toThrow();
      expect(() => service.emitToUser('user-1', 'test', {})).not.toThrow();
      expect(() => service.emitToRole('sub_admin', 'test', {})).not.toThrow();
      expect(() => service.emitAll('test', {})).not.toThrow();
    });
  });

  describe('with server configured', () => {
    beforeEach(() => {
      service.setServer(mockServer as Server);
    });

    it('emitToSuperAdmins should emit exclusively to super-admins room', () => {
      const payload = { eventId: '123' };
      service.emitToSuperAdmins('alert:created', payload);

      expect(mockServer.to).toHaveBeenCalledWith('super-admins');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith(
        'alert:created',
        payload,
      );
    });

    it('emitToAdmins should target super-admins room to prevent sub-admin disclosure', () => {
      const payload = { binId: 'bin-1' };
      service.emitToAdmins('bin:updated', payload);

      expect(mockServer.to).toHaveBeenCalledWith('super-admins');
      expect(mockRoomEmitter.to).toHaveBeenCalledWith('admins');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('bin:updated', payload);
    });

    it('emitToDistrict should route to canonical district room', () => {
      const payload = { binId: 'bin-1', district: 'Daun Penh' };
      service.emitToDistrict('Daun Penh', 'bin:updated', payload);

      expect(mockServer.to).toHaveBeenCalledWith('district:daun penh');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('bin:updated', payload);
    });

    it('emitToDistrict should chain raw district if different from canonical', () => {
      const payload = { binId: 'bin-1', district: 'Khan Daun Penh' };
      service.emitToDistrict('Khan Daun Penh', 'bin:updated', payload);

      expect(mockServer.to).toHaveBeenCalledWith('district:daun penh');
      expect(mockRoomEmitter.to).toHaveBeenCalledWith(
        'district:khan daun penh',
      );
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('bin:updated', payload);
    });

    it('emitToDistrict should no-op if district is empty string', () => {
      service.emitToDistrict('', 'bin:updated', {});
      expect(mockServer.to).not.toHaveBeenCalled();
    });

    it('emitToOwner should emit to owner room', () => {
      const payload = { binId: 'bin-owner' };
      service.emitToOwner('owner-99', 'bin:updated', payload);

      expect(mockServer.to).toHaveBeenCalledWith('owner:owner-99');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('bin:updated', payload);
    });

    it('emitToOwner should no-op if ownerId is empty', () => {
      service.emitToOwner('', 'bin:updated', {});
      expect(mockServer.to).not.toHaveBeenCalled();
    });

    it('emitToUser should emit to user room', () => {
      service.emitToUser('user-55', 'user:updated', { active: true });
      expect(mockServer.to).toHaveBeenCalledWith('user:user-55');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('user:updated', {
        active: true,
      });
    });

    it('emitToRole should emit to role room', () => {
      service.emitToRole('sub_admin', 'role:ping', { msg: 'hi' });
      expect(mockServer.to).toHaveBeenCalledWith('role:sub_admin');
      expect(mockRoomEmitter.emit).toHaveBeenCalledWith('role:ping', {
        msg: 'hi',
      });
    });

    it('emitAll should broadcast globally', () => {
      service.emitAll('system:announcement', { message: 'maintenance' });
      expect(mockServer.emit).toHaveBeenCalledWith('system:announcement', {
        message: 'maintenance',
      });
    });
  });
});
