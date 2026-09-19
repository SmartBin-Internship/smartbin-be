import { Test, TestingModule } from '@nestjs/testing';
import { Server } from 'socket.io';
import { WebsocketService } from './websocket.service';

describe('WebsocketService', () => {
  let service: WebsocketService;

  const mockRoom = {
    emit: jest.fn(),
  };

  const mockServer = {
    to: jest.fn(),
    emit: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockServer.to.mockReturnValue(mockRoom);

    const module: TestingModule = await Test.createTestingModule({
      providers: [WebsocketService],
    }).compile();

    service = module.get<WebsocketService>(WebsocketService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('emitToOwner', () => {
    it('emits into that owner’s room alone', () => {
      service.setServer(mockServer as unknown as Server);

      service.emitToOwner('owner-1', 'bin.updated', { id: 'bin-1' });

      expect(mockServer.to).toHaveBeenCalledWith('owner:owner-1');
      expect(mockRoom.emit).toHaveBeenCalledWith('bin.updated', {
        id: 'bin-1',
      });
      expect(mockServer.emit).not.toHaveBeenCalled();
    });

    // `setServer` is called from the gateway's `afterInit`, so anything emitted
    // before the gateway is up has nowhere to go and must not throw.
    it('is a no-op when no server has been set', () => {
      expect(() =>
        service.emitToOwner('owner-1', 'bin.updated', {}),
      ).not.toThrow();
      expect(mockServer.to).not.toHaveBeenCalled();
    });

    it('is a no-op when the owner id is empty', () => {
      service.setServer(mockServer as unknown as Server);

      service.emitToOwner('', 'bin.updated', {});

      expect(mockServer.to).not.toHaveBeenCalled();
      expect(mockRoom.emit).not.toHaveBeenCalled();
    });
  });

  describe('emitAll', () => {
    it('broadcasts to every connected client', () => {
      service.setServer(mockServer as unknown as Server);

      service.emitAll('maintenance.started', { at: 'now' });

      expect(mockServer.emit).toHaveBeenCalledWith('maintenance.started', {
        at: 'now',
      });
      expect(mockServer.to).not.toHaveBeenCalled();
    });

    it('is a no-op when no server has been set', () => {
      expect(() => service.emitAll('maintenance.started', {})).not.toThrow();
      expect(mockServer.emit).not.toHaveBeenCalled();
    });
  });
});
