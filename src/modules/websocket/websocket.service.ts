import { Injectable } from '@nestjs/common';
import { Server } from 'socket.io';
import { toCanonicalDistrictId } from '../../common/utils/district-jurisdiction.util';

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

  /** Room for a specific user ID */
  emitToUser(userId: string, event: string, payload: unknown) {
    if (!this.server || !userId) return;
    this.server.to(`user:${userId}`).emit(event, payload);
  }

  /** Broadcast strictly to Super-Admins for global/platform-wide events */
  emitToSuperAdmins(event: string, payload: unknown) {
    if (!this.server) return;
    this.server.to('super-admins').emit(event, payload);
  }

  /**
   * Broadcast to admin room.
   * Directed strictly to super-admins to prevent cross-district disclosure to sub-admins.
   */
  emitToAdmins(event: string, payload: unknown) {
    if (!this.server) return;
    this.server.to('super-admins').to('admins').emit(event, payload);
  }

  /** Broadcast to sockets scoped to a specific municipal district (e.g. Sub-Admins in that district) */
  emitToDistrict(district: string, event: string, payload: unknown) {
    if (!this.server || !district) return;
    const canonical = toCanonicalDistrictId(district);
    const raw = district.trim().toLowerCase();
    const target = this.server.to(`district:${canonical || raw}`);
    if (canonical && raw !== canonical) {
      target.to(`district:${raw}`);
    }
    target.emit(event, payload);
  }

  /** Broadcast to a specific user role */
  emitToRole(role: string, event: string, payload: unknown) {
    if (!this.server || !role) return;
    this.server.to(`role:${role}`).emit(event, payload);
  }

  /** Broadcast to every connected client */
  emitAll(event: string, payload: unknown) {
    if (!this.server) return;
    this.server.emit(event, payload);
  }
}
