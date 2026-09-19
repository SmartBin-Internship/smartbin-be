import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';

@Injectable()
export class WebsocketService {
  private server: Server | null = null;

  setServer(server: Server) {
    this.server = server;
  }

  /** Room for one owner: only that owner’s sockets receive events */
  private ownerRoom(ownerId: string) {
    return `owner:${ownerId}`;
  }

  emitToOwner(ownerId: string, event: string, payload: unknown) {
    if (!this.server || !ownerId) return;
    this.server.to(this.ownerRoom(ownerId)).emit(event, payload);
  }

  /** Optional: broadcast to every connected client (admin later) */
  emitAll(event: string, payload: unknown) {
    if (!this.server) return;
    this.server.emit(event, payload);
  }
}
