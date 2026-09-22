import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Server, Socket } from 'socket.io';
import { WebsocketService } from './websocket.service';
import { User, UserRole } from '../users/entities/user.entity';
import { toCanonicalDistrictId } from '../../common/utils/district-jurisdiction.util';

type JwtPayload = {
  sub?: string;
  userId?: string;
  email?: string;
  role?: string;
};

type SocketUserData = {
  userId: string;
  role?: string;
  email?: string;
};

type AuthenticatedSocket = Socket & {
  data: SocketUserData;
};

@WebSocketGateway({
  cors: {
    origin: process.env.WS_CORS_ORIGIN || process.env.FRONTEND_URL || true,
    credentials: true,
  },
  path: process.env.WS_PATH || '/socket.io',
})
export class WebsocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(WebsocketGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly wsService: WebsocketService,
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  afterInit(server: Server) {
    this.wsService.setServer(server);
    this.logger.log('WebSocket gateway ready');
  }

  async handleConnection(client: Socket) {
    try {
      const token =
        (client.handshake.auth?.token as string | undefined) ||
        client.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '');

      if (!token) {
        this.logger.warn(`WS reject ${client.id}: no token`);
        client.disconnect(true);
        return;
      }

      const secret =
        this.config.get<string>('jwt.secret') ||
        this.config.get<string>('JWT_SECRET') ||
        process.env.JWT_SECRET;

      const payload = this.jwtService.verify<JwtPayload>(token, {
        secret,
      });

      const userId = payload.sub || payload.userId;
      if (!userId) {
        client.disconnect(true);
        return;
      }

      // Same as HTTP JWT strategy: user must exist and be active
      const user = await this.userRepository.findOne({
        where: { id: userId },
        select: {
          id: true,
          role: true,
          email: true,
          district: true,
          isActive: true,
        },
      });

      if (!user || !user.isActive) {
        this.logger.warn(
          `WS reject ${client.id}: user inactive or missing (${userId})`,
        );
        client.disconnect(true);
        return;
      }

      const authed = client as AuthenticatedSocket;
      authed.data = {
        userId: user.id,
        role: user.role,
        email: user.email,
      };

      // 1. User & owner rooms
      await client.join(`user:${user.id}`);
      await client.join(`owner:${user.id}`);

      // 2. Role-based rooms
      await client.join(`role:${user.role}`);
      if (user.role === UserRole.SUPER_ADMIN) {
        // Global administrative events are strictly restricted to Super-Admins
        await client.join('super-admins');
        await client.join('admins');
      }

      // 3. District-based room for localized notifications (Sub-Admins and authorized operational staff like Technicians)
      // Super-Admins are excluded from district rooms because they receive global events via the super-admins room.
      // Owners and Collectors are excluded from district rooms: owners only receive updates for their own bins via owner:${id},
      // and collectors are excluded from telemetry/alert broadcasting to prevent authorization bypass.
      if (
        (user.role === UserRole.SUB_ADMIN ||
          user.role === UserRole.TECHNICIAN) &&
        user.district &&
        user.district.trim()
      ) {
        const canonical = toCanonicalDistrictId(user.district);
        if (canonical) {
          await client.join(`district:${canonical}`);
        }
        const rawNormalized = user.district.trim().toLowerCase();
        if (rawNormalized && rawNormalized !== canonical) {
          await client.join(`district:${rawNormalized}`);
        }
      }

      this.logger.log(
        `WS connected ${client.id} user=${user.id} role=${user.role}`,
      );
      client.emit('connected', { userId: user.id, ok: true });
    } catch (err) {
      this.logger.warn(`WS auth failed ${client.id}: ${String(err)}`);
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`WS disconnected ${client.id}`);
  }
}
