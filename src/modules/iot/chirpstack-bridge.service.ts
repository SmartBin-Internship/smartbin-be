import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as https from 'https';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';
import { AlertsService } from '../alerts/alerts.service';
import { UserRole } from '../users/entities/user.entity';
import { buildDistrictWhereClause } from '../../common/utils/district-jurisdiction.util';
import { getGatewayHeartbeatTimeoutMs } from '../../common/utils/gateway-heartbeat.util';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

export interface ChirpStackGatewayStatus {
  gatewayId: string;
  name?: string;
  lastSeenAt: Date | null;
  isOnline: boolean;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
  rawResponse?: any;
}

@Injectable()
export class ChirpstackBridgeService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ChirpstackBridgeService.name);
  private syncTimer: NodeJS.Timeout | null = null;
  private initialTimer: NodeJS.Timeout | null = null;
  private isSyncing = false;

  constructor(
    @InjectRepository(Gateway)
    private readonly gatewayRepository: Repository<Gateway>,
    private readonly configService: ConfigService,
    private readonly websocketService: WebsocketService,
    @Optional()
    private readonly alertsService?: AlertsService,
  ) {}

  onApplicationBootstrap() {
    const host = this.getChirpStackHost();
    const token = this.getChirpStackToken();

    if (host && token) {
      this.logger.log(
        `ChirpStack Bridge active. Connecting to ${host} for gateway status synchronization.`,
      );
      // Run initial sync after a short delay to allow app bootstrap
      this.initialTimer = setTimeout(() => {
        void this.syncAllGateways();
      }, 3000);
      this.initialTimer.unref();

      // Schedule periodic background sync every 10 minutes (configurable, default: 600s)
      const syncIntervalMs = this.getSyncIntervalMs();
      this.syncTimer = setInterval(() => {
        void this.syncAllGateways();
      }, syncIntervalMs);
      this.syncTimer.unref();
    } else {
      this.logger.warn(
        'ChirpStack Bridge disabled: CHIRPSTACK_SERVER_HOST or CHIRPSTACK_API_TOKEN not configured.',
      );
    }
  }

  onModuleDestroy() {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.syncTimer) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
  }

  /**
   * Synchronize all registered gateways with ChirpStack.
   */
  async syncAllGateways(): Promise<{
    total: number;
    synced: number;
    results: ChirpStackGatewayStatus[];
  }> {
    if (this.isSyncing) {
      return { total: 0, synced: 0, results: [] };
    }

    const host = this.getChirpStackHost();
    const token = this.getChirpStackToken();

    if (!host || !token) {
      return { total: 0, synced: 0, results: [] };
    }

    this.isSyncing = true;
    const results: ChirpStackGatewayStatus[] = [];

    try {
      const gateways = await this.gatewayRepository.find({
        where: {},
      });

      for (const gw of gateways) {
        if (!gw.eui || !gw.eui.trim()) continue;

        const normalizedEui = gw.eui.trim().toLowerCase();
        try {
          const chirpStatus = await this.fetchGatewayStatus(
            host,
            normalizedEui,
            token,
          );

          if (chirpStatus) {
            results.push(chirpStatus);

            const chirpLat =
              chirpStatus.latitude != null
                ? Number(chirpStatus.latitude)
                : null;
            const chirpLon =
              chirpStatus.longitude != null
                ? Number(chirpStatus.longitude)
                : null;
            const currentLat = gw.latitude != null ? Number(gw.latitude) : null;
            const currentLon =
              gw.longitude != null ? Number(gw.longitude) : null;

            const latChanged =
              chirpLat !== null &&
              (currentLat === null ||
                Math.abs(currentLat - chirpLat) > 0.000001);
            const lonChanged =
              chirpLon !== null &&
              (currentLon === null ||
                Math.abs(currentLon - chirpLon) > 0.000001);

            const changed =
              gw.isOnline !== chirpStatus.isOnline ||
              (chirpStatus.lastSeenAt &&
                (!gw.lastSeenAt ||
                  gw.lastSeenAt.getTime() !==
                    chirpStatus.lastSeenAt.getTime())) ||
              latChanged ||
              lonChanged;

            if (changed) {
              const previousOnline = gw.isOnline;
              gw.isOnline = chirpStatus.isOnline;
              if (chirpStatus.lastSeenAt) {
                gw.lastSeenAt = chirpStatus.lastSeenAt;
              }
              if (chirpLat !== null) {
                gw.latitude = chirpLat;
              }
              if (chirpLon !== null) {
                gw.longitude = chirpLon;
              }
              await this.gatewayRepository.save(gw);

              if (previousOnline !== gw.isOnline) {
                this.logger.log(
                  `Gateway "${gw.name}" (${gw.eui}) transitioned to ${gw.isOnline ? 'ONLINE' : 'OFFLINE'} (lastSeen: ${gw.lastSeenAt?.toISOString()})`,
                );
              } else {
                // Log as Debug
                this.logger.debug(
                  `Synced Gateway "${gw.name}" (${gw.eui}) with ChirpStack: status=${gw.isOnline ? 'ONLINE' : 'OFFLINE'}, lastSeen=${gw.lastSeenAt?.toISOString()}`,
                );
              }

              // Broadcast live WebSocket update to admin dashboard
              const updatePayload = {
                gatewayId: gw.id,
                eui: gw.eui,
                name: gw.name,
                isOnline: gw.isOnline,
                lastSeenAt: gw.lastSeenAt?.toISOString(),
                district: gw.district,
                latitude:
                  gw.latitude !== undefined && gw.latitude !== null
                    ? Number(gw.latitude)
                    : null,
                longitude:
                  gw.longitude !== undefined && gw.longitude !== null
                    ? Number(gw.longitude)
                    : null,
              };

              this.websocketService.emitToSuperAdmins(
                'gateway:updated',
                updatePayload,
              );
              if (gw.district) {
                this.websocketService.emitToDistrict(
                  gw.district,
                  'gateway:updated',
                  updatePayload,
                );
              }

              // Trigger formal alert item when gateway goes offline or gets back online
              if (previousOnline !== gw.isOnline && this.alertsService) {
                await this.alertsService.handleGatewayStatusChange(
                  gw,
                  gw.isOnline,
                );
              }
            }
          }
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : String(err);
          this.logger.debug(
            `Failed to sync gateway ${gw.eui} with ChirpStack: ${errMsg}`,
          );
        }
      }

      return {
        total: gateways.length,
        synced: results.length,
        results,
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * District-aware gateway synchronization for authenticated admin users.
   * SUPER_ADMIN: syncs all gateways (delegates to syncAllGateways).
   * SUB_ADMIN: queries only gateways in the caller's district, syncs those,
   *            and returns only in-district results.
   */
  async syncGatewaysByUser(user: RequestUser): Promise<{
    total: number;
    synced: number;
    results: ChirpStackGatewayStatus[];
  }> {
    // Super Admin: full sync, no district restriction
    if (user.role === UserRole.SUPER_ADMIN) {
      return this.syncAllGateways();
    }

    // SUB_ADMIN: restrict to their assigned district
    const host = this.getChirpStackHost();
    const token = this.getChirpStackToken();

    if (!host || !token) {
      return { total: 0, synced: 0, results: [] };
    }

    const districtClause = buildDistrictWhereClause(
      'gateway.district',
      'userDist',
      user.district,
    );

    let gateways: Gateway[];
    if (districtClause) {
      gateways = await this.gatewayRepository
        .createQueryBuilder('gateway')
        .where(districtClause.sql, districtClause.params)
        .getMany();
    } else {
      // Sub-Admin without an assigned district: no gateways visible
      return { total: 0, synced: 0, results: [] };
    }

    const results: ChirpStackGatewayStatus[] = [];

    for (const gw of gateways) {
      if (!gw.eui || !gw.eui.trim()) continue;

      const normalizedEui = gw.eui.trim().toLowerCase();
      try {
        const chirpStatus = await this.fetchGatewayStatus(
          host,
          normalizedEui,
          token,
        );

        if (chirpStatus) {
          results.push(chirpStatus);

          const chirpLat =
            chirpStatus.latitude != null ? Number(chirpStatus.latitude) : null;
          const chirpLon =
            chirpStatus.longitude != null
              ? Number(chirpStatus.longitude)
              : null;
          const currentLat = gw.latitude != null ? Number(gw.latitude) : null;
          const currentLon = gw.longitude != null ? Number(gw.longitude) : null;

          const latChanged =
            chirpLat !== null &&
            (currentLat === null || Math.abs(currentLat - chirpLat) > 0.000001);
          const lonChanged =
            chirpLon !== null &&
            (currentLon === null || Math.abs(currentLon - chirpLon) > 0.000001);

          const changed =
            gw.isOnline !== chirpStatus.isOnline ||
            (chirpStatus.lastSeenAt &&
              (!gw.lastSeenAt ||
                gw.lastSeenAt.getTime() !==
                  chirpStatus.lastSeenAt.getTime())) ||
            latChanged ||
            lonChanged;

          if (changed) {
            const previousOnline = gw.isOnline;
            gw.isOnline = chirpStatus.isOnline;
            if (chirpStatus.lastSeenAt) {
              gw.lastSeenAt = chirpStatus.lastSeenAt;
            }
            if (chirpLat !== null) {
              gw.latitude = chirpLat;
            }
            if (chirpLon !== null) {
              gw.longitude = chirpLon;
            }
            await this.gatewayRepository.save(gw);

            if (previousOnline !== gw.isOnline) {
              this.logger.log(
                `Gateway "${gw.name}" (${gw.eui}) transitioned to ${gw.isOnline ? 'ONLINE' : 'OFFLINE'} (lastSeen: ${gw.lastSeenAt?.toISOString()})`,
              );
            } else {
              this.logger.debug(
                `Synced Gateway "${gw.name}" (${gw.eui}) with ChirpStack: status=${gw.isOnline ? 'ONLINE' : 'OFFLINE'}, lastSeen=${gw.lastSeenAt?.toISOString()}`,
              );
            }

            // Broadcast live WebSocket update to admin dashboard
            const updatePayload = {
              gatewayId: gw.id,
              eui: gw.eui,
              name: gw.name,
              isOnline: gw.isOnline,
              lastSeenAt: gw.lastSeenAt?.toISOString(),
              district: gw.district,
              latitude:
                gw.latitude !== undefined && gw.latitude !== null
                  ? Number(gw.latitude)
                  : null,
              longitude:
                gw.longitude !== undefined && gw.longitude !== null
                  ? Number(gw.longitude)
                  : null,
            };

            this.websocketService.emitToSuperAdmins(
              'gateway:updated',
              updatePayload,
            );
            if (gw.district) {
              this.websocketService.emitToDistrict(
                gw.district,
                'gateway:updated',
                updatePayload,
              );
            }

            // Trigger formal alert when gateway goes offline or gets back online
            if (previousOnline !== gw.isOnline && this.alertsService) {
              await this.alertsService.handleGatewayStatusChange(
                gw,
                gw.isOnline,
              );
            }
          }
        }
      } catch (err: unknown) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.logger.debug(
          `Failed to sync gateway ${gw.eui} with ChirpStack: ${errMsg}`,
        );
      }
    }

    return {
      total: gateways.length,
      synced: results.length,
      results,
    };
  }

  /**
   * Fetch gateway status directly from ChirpStack v4 gRPC-Web endpoint.
   */
  async fetchGatewayStatus(
    host: string,
    gatewayId: string,
    token: string,
  ): Promise<ChirpStackGatewayStatus | null> {
    const cleanGwId = gatewayId.toLowerCase().replace(/[^0-9a-f]/g, '');
    if (!cleanGwId) return null;

    const gwBuf = Buffer.from(cleanGwId, 'utf8');
    // Protobuf GetGatewayRequest: field 1 = gateway_id (tag: 0x0a)
    const protoMsg = Buffer.concat([Buffer.from([0x0a, gwBuf.length]), gwBuf]);

    // gRPC-Web framing: 1 byte flags (0), 4 bytes length, followed by proto message
    const frame = Buffer.alloc(5 + protoMsg.length);
    frame.writeUInt8(0, 0);
    frame.writeUInt32BE(protoMsg.length, 1);
    protoMsg.copy(frame, 5);

    return new Promise((resolve) => {
      const cleanHost = host.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
      const req = https.request(
        {
          hostname: cleanHost,
          port: 443,
          path: '/api.GatewayService/Get',
          method: 'POST',
          headers: {
            'content-type': 'application/grpc-web+proto',
            'x-grpc-web': '1',
            authorization: `Bearer ${token}`,
            'content-length': frame.length,
          },
          timeout: 8000,
        },
        (res) => {
          if (res.statusCode !== 200) {
            resolve(null);
            return;
          }

          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            try {
              const raw = Buffer.concat(chunks);
              if (raw.length <= 5) {
                resolve(null);
                return;
              }

              // Skip 5-byte gRPC-Web header
              const protoPayload = raw.slice(5);
              const top = this.decodeProtobuf(protoPayload);

              // Field 4 in GetGatewayResponse is last_seen_at (google.protobuf.Timestamp)
              let lastSeenAt: Date | null = null;
              if (top[4]) {
                const ts = this.decodeProtobuf(top[4] as Buffer);
                if (ts[1] !== undefined) {
                  const seconds = Number(ts[1]);
                  lastSeenAt = new Date(seconds * 1000);
                }
              }

              // Extract gateway name & GPS location if present (field 1 of GetGatewayResponse)
              let name: string | undefined;
              let latitude: number | null = null;
              let longitude: number | null = null;
              let altitude: number | null = null;

              if (top[1] && Buffer.isBuffer(top[1])) {
                const gwObj = this.decodeProtobuf(top[1]);
                if (gwObj[2] && Buffer.isBuffer(gwObj[2])) {
                  name = gwObj[2].toString('utf8');
                }
                // Location is subfield 4 (common.Location: 1=lat, 2=lon, 3=alt)
                if (gwObj[4] && Buffer.isBuffer(gwObj[4])) {
                  const locObj = this.decodeProtobuf(gwObj[4]);
                  if (typeof locObj[1] === 'number') latitude = locObj[1];
                  if (typeof locObj[2] === 'number') longitude = locObj[2];
                  if (typeof locObj[3] === 'number') altitude = locObj[3];
                }
              }

              const timeoutMs = this.getHeartbeatTimeoutMs();
              const isOnline = lastSeenAt
                ? Date.now() - lastSeenAt.getTime() <= timeoutMs
                : false;

              resolve({
                gatewayId: cleanGwId,
                name,
                lastSeenAt,
                isOnline,
                latitude,
                longitude,
                altitude,
              });
            } catch {
              resolve(null);
            }
          });
        },
      );

      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });

      req.write(frame);
      req.end();
    });
  }

  /**
   * Lightweight decoder for Protocol Buffers payloads without third-party dependencies.
   */
  private decodeProtobuf(
    buf: Buffer,
  ): Record<number, bigint | Buffer | number> {
    let pos = 0;
    const fields: Record<number, bigint | Buffer | number> = {};

    while (pos < buf.length) {
      let tagByte = 0;
      let shift = 0;
      while (pos < buf.length) {
        const b = buf[pos++];
        tagByte |= (b & 0x7f) << shift;
        shift += 7;
        if ((b & 0x80) === 0) break;
      }

      const fieldNum = tagByte >> 3;
      const wireType = tagByte & 0x07;

      if (wireType === 0) {
        // Varint
        let val = 0n;
        let s = 0n;
        while (pos < buf.length) {
          const b = buf[pos++];
          val |= BigInt(b & 0x7f) << s;
          s += 7n;
          if ((b & 0x80) === 0) break;
        }
        fields[fieldNum] = val;
      } else if (wireType === 2) {
        // Length-delimited (string, bytes, embedded message)
        let len = 0;
        let s = 0;
        while (pos < buf.length) {
          const b = buf[pos++];
          len |= (b & 0x7f) << s;
          s += 7;
          if ((b & 0x80) === 0) break;
        }
        fields[fieldNum] = buf.slice(pos, pos + len);
        pos += len;
      } else if (wireType === 1) {
        // 64-bit float (double / fixed64)
        if (pos + 8 <= buf.length) {
          fields[fieldNum] = buf.readDoubleLE(pos);
          pos += 8;
        } else {
          break;
        }
      } else if (wireType === 5) {
        // 32-bit float
        if (pos + 4 <= buf.length) {
          fields[fieldNum] = buf.readFloatLE(pos);
          pos += 4;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    return fields;
  }

  private getChirpStackHost(): string {
    const raw =
      this.configService.get<string>('CHIRPSTACK_SERVER_HOST') ||
      process.env.CHIRPSTACK_SERVER_HOST ||
      '';
    return raw
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .trim();
  }

  private getChirpStackToken(): string {
    return (
      this.configService.get<string>('CHIRPSTACK_API_TOKEN') ||
      process.env.CHIRPSTACK_API_TOKEN ||
      ''
    ).trim();
  }

  private getHeartbeatTimeoutMs(): number {
    return getGatewayHeartbeatTimeoutMs(this.configService);
  }

  getSyncIntervalMs(): number {
    const sec =
      this.configService.get<number>(
        'CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS',
      ) ||
      (process.env.CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS
        ? parseInt(process.env.CHIRPSTACK_GATEWAY_SYNC_INTERVAL_SECONDS, 10)
        : 600); // 10 minutes default
    return sec * 1000;
  }
}
