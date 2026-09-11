import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository, In, DataSource } from 'typeorm';
import { Gateway } from './entities/gateway.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { CreateGatewayDto } from './dto/create-gateway.dto';
import { UpdateGatewayDto } from './dto/update-gateway.dto';
import { QueryGatewaysDto } from './dto/query-gateways.dto';
import { GatewayHeartbeatDto } from './dto/gateway-heartbeat.dto';
import { UserRole } from '../users/entities/user.entity';
import {
  assertDistrictJurisdiction,
  isMatchingDistrict,
  buildDistrictWhereClause,
  getCanonicalDistrictVariants,
  extractDistrictFromLocation,
  toCanonicalDistrictName,
} from '../../common/utils/district-jurisdiction.util';

export const DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

@Injectable()
export class GatewaysService {
  constructor(
    @InjectRepository(Gateway)
    private readonly gatewayRepository: Repository<Gateway>,
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,
    private readonly dataSource: DataSource,
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  /**
   * Heartbeat timeout in milliseconds (defaults to 5 minutes)
   */
  getHeartbeatTimeoutMs(): number {
    const configTimeoutSec =
      this.configService?.get<number>('GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') ||
      this.configService?.get<number>('GATEWAY_HEARTBEAT_TIMEOUT') ||
      (process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS
        ? parseInt(process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS, 10)
        : undefined);

    if (configTimeoutSec && !isNaN(configTimeoutSec)) {
      return configTimeoutSec * 1000;
    }

    return DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS;
  }

  /**
   * Heartbeat cutoff threshold date
   */
  getHeartbeatThreshold(): Date {
    return new Date(Date.now() - this.getHeartbeatTimeoutMs());
  }

  /**
   * Check if a gateway is actively online based on isOnline flag and lastSeenAt timestamp
   */
  isGatewayOnline(gateway: Gateway, threshold?: Date): boolean {
    if (!gateway.isOnline || !gateway.lastSeenAt) {
      return false;
    }
    const cutoff = threshold || this.getHeartbeatThreshold();
    const lastSeen =
      gateway.lastSeenAt instanceof Date
        ? gateway.lastSeenAt
        : new Date(gateway.lastSeenAt);

    if (isNaN(lastSeen.getTime())) {
      return false;
    }

    return lastSeen.getTime() >= cutoff.getTime();
  }

  /**
   * Translate common Postgres constraint errors (e.g. unique constraint 23505)
   */
  private handleDbError(error: unknown, eui?: string): never {
    const err = error as { code?: string };
    if (err?.code === '23505') {
      throw new ConflictException(
        eui
          ? `A gateway with EUI '${eui}' already exists`
          : 'A gateway with this EUI already exists',
      );
    }
    throw error;
  }

  /**
   * Register a new gateway
   */
  async create(dto: CreateGatewayDto, user?: RequestUser): Promise<Gateway> {
    // Auto-derive district if not provided or clean "Khan " prefix
    if (!dto.district || !dto.district.trim()) {
      const derived = extractDistrictFromLocation(dto.locationName);
      if (derived) {
        dto.district = toCanonicalDistrictName(derived) || derived.trim();
      }
    } else {
      dto.district =
        toCanonicalDistrictName(dto.district) || dto.district.trim();
    }

    if (user?.role === UserRole.SUB_ADMIN) {
      if (dto.district === null) {
        throw new ForbiddenException(
          'Forbidden: Sub-Administrators cannot set district to null',
        );
      }
      if (dto.district === undefined && user.district) {
        dto.district = user.district;
      }
      assertDistrictJurisdiction(
        user,
        dto.district,
        dto.locationName,
        'register gateway',
      );
    }

    const existing = await this.gatewayRepository.findOne({
      where: { eui: dto.eui },
      withDeleted: true,
    });

    if (existing) {
      if (existing.deletedAt) {
        if (user) {
          assertDistrictJurisdiction(
            user,
            existing.district,
            existing.locationName,
            'restore gateway',
          );
          if (user.role === UserRole.SUB_ADMIN && dto.district !== undefined) {
            if (
              dto.district === null ||
              !isMatchingDistrict(user.district, dto.district, dto.locationName)
            ) {
              throw new ForbiddenException(
                `Forbidden: You cannot transfer gateway to a district outside your designated jurisdiction (${user.district})`,
              );
            }
          }
        }

        // Restore soft-deleted gateway atomically in a single transaction
        try {
          const restoredGateway = await this.dataSource.transaction(
            async (manager) => {
              await manager.restore(Gateway, existing.id);
              Object.assign(existing, dto);
              existing.deletedAt = null;
              return await manager.save(Gateway, existing);
            },
          );
          restoredGateway.isOnline = this.isGatewayOnline(restoredGateway);
          return restoredGateway;
        } catch (error) {
          this.handleDbError(error, dto.eui);
        }
      }
      throw new ConflictException(
        `A gateway with EUI '${dto.eui}' already exists`,
      );
    }

    try {
      const gateway = this.gatewayRepository.create(dto);
      const saved = await this.gatewayRepository.save(gateway);
      saved.isOnline = this.isGatewayOnline(saved);
      return saved;
    } catch (error) {
      this.handleDbError(error, dto.eui);
    }
  }

  /**
   * Gateway statistics (Total, Online, Offline, Total Connected Bins)
   */
  async getStats(user?: RequestUser, district?: string) {
    const threshold = this.getHeartbeatThreshold();

    if (user?.role === UserRole.SUB_ADMIN) {
      const gwClause = buildDistrictWhereClause(
        'gateway.district',
        'dist',
        user.district,
      );
      const binClause = buildDistrictWhereClause(
        'bin.district',
        'dist',
        user.district,
      );
      if (!gwClause || !binClause) {
        return { total: 0, online: 0, offline: 0, totalConnectedBins: 0 };
      }
      const [total, online, totalConnectedBins] = await Promise.all([
        this.gatewayRepository
          .createQueryBuilder('gateway')
          .where(gwClause.sql, gwClause.params)
          .getCount(),
        this.gatewayRepository
          .createQueryBuilder('gateway')
          .where('gateway.isOnline = :isOnline', { isOnline: true })
          .andWhere('gateway.lastSeenAt IS NOT NULL')
          .andWhere('gateway.lastSeenAt >= :threshold', { threshold })
          .andWhere(gwClause.sql, gwClause.params)
          .getCount(),
        this.binRepository
          .createQueryBuilder('bin')
          .where('bin.gateway_id IS NOT NULL')
          .andWhere(binClause.sql, binClause.params)
          .getCount(),
      ]);

      const offline = Math.max(0, total - online);

      return {
        total,
        online,
        offline,
        totalConnectedBins,
      };
    }

    // SUPER_ADMIN and TECHNICIAN have visibility across all gateways (with optional district filter)
    if (!user || user.role !== UserRole.OWNER) {
      if (district && district.trim() && district.toLowerCase() !== 'all') {
        const gwClause2 = buildDistrictWhereClause(
          'gateway.district',
          'dist',
          district,
        );
        const binClause2 = buildDistrictWhereClause(
          'bin.district',
          'dist',
          district,
        );
        const [total, online, totalConnectedBins] = await Promise.all([
          this.gatewayRepository
            .createQueryBuilder('gateway')
            .where(gwClause2!.sql, gwClause2!.params)
            .getCount(),
          this.gatewayRepository
            .createQueryBuilder('gateway')
            .where('gateway.isOnline = :isOnline', { isOnline: true })
            .andWhere('gateway.lastSeenAt IS NOT NULL')
            .andWhere('gateway.lastSeenAt >= :threshold', { threshold })
            .andWhere(gwClause2!.sql, gwClause2!.params)
            .getCount(),
          this.binRepository
            .createQueryBuilder('bin')
            .where('bin.gateway_id IS NOT NULL')
            .andWhere(binClause2!.sql, binClause2!.params)
            .getCount(),
        ]);

        const offline = Math.max(0, total - online);

        return {
          total,
          online,
          offline,
          totalConnectedBins,
        };
      }

      const [total, online, totalConnectedBins] = await Promise.all([
        this.gatewayRepository.count(),
        this.gatewayRepository
          .createQueryBuilder('gateway')
          .where('gateway.isOnline = :isOnline', { isOnline: true })
          .andWhere('gateway.lastSeenAt IS NOT NULL')
          .andWhere('gateway.lastSeenAt >= :threshold', { threshold })
          .getCount(),
        this.binRepository
          .createQueryBuilder('bin')
          .where('bin.gateway_id IS NOT NULL')
          .getCount(),
      ]);

      const offline = Math.max(0, total - online);

      return {
        total,
        online,
        offline,
        totalConnectedBins,
      };
    }

    // Scoped for OWNER: only count gateways and bins associated with this owner
    const baseGatewayQb = (isOnline?: boolean) => {
      const qb = this.gatewayRepository
        .createQueryBuilder('gateway')
        .innerJoin(
          'gateway.bins',
          'bin',
          'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
          { ownerId: user.userId },
        );
      if (isOnline === true) {
        qb.andWhere('gateway.isOnline = :isOnline', { isOnline: true })
          .andWhere('gateway.lastSeenAt IS NOT NULL')
          .andWhere('gateway.lastSeenAt >= :threshold', { threshold });
      } else if (isOnline === false) {
        qb.andWhere(
          '(gateway.isOnline = :isOnlineFalse OR gateway.lastSeenAt IS NULL OR gateway.lastSeenAt < :threshold)',
          { isOnlineFalse: false, threshold },
        );
      }
      return qb.select('COUNT(DISTINCT gateway.id)', 'count');
    };

    const [totalRaw, onlineRaw, offlineRaw, totalConnectedBins] =
      await Promise.all([
        baseGatewayQb().getRawOne<{ count?: string | number }>(),
        baseGatewayQb(true).getRawOne<{ count?: string | number }>(),
        baseGatewayQb(false).getRawOne<{ count?: string | number }>(),
        this.binRepository
          .createQueryBuilder('bin')
          .where('bin.gateway_id IS NOT NULL')
          .andWhere('bin.ownerId = :ownerId', { ownerId: user.userId })
          .getCount(),
      ]);

    const total = parseInt(String(totalRaw?.count || '0'), 10);
    const online = parseInt(String(onlineRaw?.count || '0'), 10);
    const offline = parseInt(String(offlineRaw?.count || '0'), 10);

    return {
      total,
      online,
      offline,
      totalConnectedBins,
    };
  }

  /**
   * List all gateways with optional search and online filter
   */
  async findAll(query: QueryGatewaysDto, user?: RequestUser) {
    const qb = this.gatewayRepository
      .createQueryBuilder('gateway')
      .orderBy('gateway.createdAt', 'DESC');

    if (user && user.role === UserRole.OWNER) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.gateway_id = gateway.id AND sb.owner_id = :ownerId AND sb.deleted_at IS NULL)',
        { ownerId: user.userId },
      );
      qb.leftJoinAndSelect(
        'gateway.bins',
        'bin',
        'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
        { ownerId: user.userId },
      );
    } else if (user && user.role === UserRole.SUB_ADMIN) {
      const gwClause = buildDistrictWhereClause(
        'gateway.district',
        'subAdminDist',
        user.district,
      );
      if (gwClause) {
        qb.andWhere(gwClause.sql, gwClause.params);
        const binVariants = getCanonicalDistrictVariants(user.district);
        qb.leftJoinAndSelect(
          'gateway.bins',
          'bin',
          'bin.deletedAt IS NULL AND LOWER(TRIM(bin.district)) IN (:...subAdminBinDist)',
          { subAdminBinDist: binVariants },
        );
      } else {
        qb.andWhere('1 = 0');
        qb.leftJoinAndSelect('gateway.bins', 'bin');
      }
    } else {
      if (
        query.district &&
        query.district.trim() &&
        query.district.toLowerCase() !== 'all'
      ) {
        const queryClause = buildDistrictWhereClause(
          'gateway.district',
          'queryDist',
          query.district,
        );
        if (queryClause) {
          qb.andWhere(queryClause.sql, queryClause.params);
        }
      }
      qb.leftJoinAndSelect('gateway.bins', 'bin');
    }

    qb.leftJoinAndSelect('bin.status', 'binStatus');

    if (query.search) {
      const searchPattern = `%${query.search.trim()}%`;
      qb.andWhere(
        '(gateway.name ILIKE :search OR gateway.eui ILIKE :search OR gateway.locationName ILIKE :search)',
        { search: searchPattern },
      );
    }

    const threshold = this.getHeartbeatThreshold();

    if (query.isOnline !== undefined) {
      if (query.isOnline === true) {
        qb.andWhere('gateway.isOnline = :isOnline', { isOnline: true })
          .andWhere('gateway.lastSeenAt IS NOT NULL')
          .andWhere('gateway.lastSeenAt >= :threshold', { threshold });
      } else {
        qb.andWhere(
          '(gateway.isOnline = :isOnlineFalse OR gateway.lastSeenAt IS NULL OR gateway.lastSeenAt < :threshold)',
          { isOnlineFalse: false, threshold },
        );
      }
    }

    const gateways = await qb.getMany();

    return gateways.map((gateway) => ({
      ...gateway,
      isOnline: this.isGatewayOnline(gateway, threshold),
      connectedBinsCount: gateway.bins ? gateway.bins.length : 0,
    }));
  }

  /**
   * Get single gateway details with connected bins
   */
  async findOne(id: string, user?: RequestUser): Promise<Gateway> {
    const qb = this.gatewayRepository
      .createQueryBuilder('gateway')
      .where('gateway.id = :id', { id });

    if (user && user.role === UserRole.OWNER) {
      qb.andWhere(
        'EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.gateway_id = gateway.id AND sb.owner_id = :ownerId AND sb.deleted_at IS NULL)',
        { ownerId: user.userId },
      );
      qb.leftJoinAndSelect(
        'gateway.bins',
        'bin',
        'bin.ownerId = :ownerId AND bin.deletedAt IS NULL',
        { ownerId: user.userId },
      );
    } else if (user && user.role === UserRole.SUB_ADMIN) {
      const gwClause = buildDistrictWhereClause(
        'gateway.district',
        'subAdminDist',
        user.district,
      );
      if (gwClause) {
        qb.andWhere(gwClause.sql, gwClause.params);
        const binVariants = getCanonicalDistrictVariants(user.district);
        qb.leftJoinAndSelect(
          'gateway.bins',
          'bin',
          'bin.deletedAt IS NULL AND LOWER(TRIM(bin.district)) IN (:...subAdminBinDist)',
          { subAdminBinDist: binVariants },
        );
      } else {
        qb.andWhere('1 = 0');
        qb.leftJoinAndSelect('gateway.bins', 'bin');
      }
    } else {
      qb.leftJoinAndSelect('gateway.bins', 'bin');
    }

    qb.leftJoinAndSelect('bin.status', 'binStatus').leftJoinAndSelect(
      'bin.owner',
      'binOwner',
    );

    const gateway = await qb.getOne();

    if (!gateway) {
      throw new NotFoundException(`Gateway with ID '${id}' not found`);
    }

    gateway.isOnline = this.isGatewayOnline(gateway);

    return gateway;
  }

  /**
   * Update gateway details
   */
  async update(
    id: string,
    dto: UpdateGatewayDto,
    user?: RequestUser,
  ): Promise<Gateway> {
    const gateway = await this.gatewayRepository.findOne({ where: { id } });

    if (!gateway) {
      throw new NotFoundException(`Gateway with ID '${id}' not found`);
    }

    if (dto.district) {
      dto.district =
        toCanonicalDistrictName(dto.district) || dto.district.trim();
    } else if (dto.locationName && !gateway.district) {
      const derived = extractDistrictFromLocation(dto.locationName);
      if (derived) {
        dto.district = toCanonicalDistrictName(derived) || derived.trim();
      }
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        gateway.district,
        gateway.locationName,
        'update gateway',
      );
      if (user.role === UserRole.SUB_ADMIN && dto.district !== undefined) {
        if (
          dto.district === null ||
          !isMatchingDistrict(user.district, dto.district, dto.locationName)
        ) {
          throw new ForbiddenException(
            `Forbidden: You cannot transfer gateway to a district outside your designated jurisdiction (${user.district})`,
          );
        }
      }
    }

    if (dto.eui && dto.eui !== gateway.eui) {
      const existing = await this.gatewayRepository.findOne({
        where: { eui: dto.eui },
      });
      if (existing && existing.id !== id) {
        throw new ConflictException(
          `A gateway with EUI '${dto.eui}' already exists`,
        );
      }
    }

    try {
      Object.assign(gateway, dto);
      const saved = await this.gatewayRepository.save(gateway);
      saved.isOnline = this.isGatewayOnline(saved);
      return saved;
    } catch (error) {
      this.handleDbError(error, dto.eui ?? gateway.eui);
    }
  }

  /**
   * Soft-delete a gateway and unassign all connected bins
   */
  async remove(id: string, user?: RequestUser): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const lockedGateway = await manager.findOne(Gateway, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!lockedGateway) {
        throw new NotFoundException(`Gateway with ID '${id}' not found`);
      }

      if (user) {
        assertDistrictJurisdiction(
          user,
          lockedGateway.district,
          lockedGateway.locationName,
          'delete gateway',
        );
      }

      // Unassign all bins linked to this gateway
      await manager.update(
        SmartBin,
        { gatewayId: id },
        { gatewayId: null, gateway: null },
      );

      await manager.softDelete(Gateway, id);
    });
  }

  /**
   * Assign smart bins to a gateway
   */
  async assignBins(
    id: string,
    binIds: string[],
    user?: RequestUser,
  ): Promise<Gateway> {
    if (!binIds || binIds.length === 0) {
      throw new BadRequestException('At least one bin ID must be provided');
    }

    await this.dataSource.transaction(async (manager) => {
      const gateway = await manager.findOne(Gateway, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!gateway) {
        throw new NotFoundException(`Gateway with ID '${id}' not found`);
      }

      if (user) {
        assertDistrictJurisdiction(
          user,
          gateway.district,
          gateway.locationName,
          'assign bins to gateway',
        );
      }

      const bins = await manager.findBy(SmartBin, { id: In(binIds) });

      if (bins.length !== binIds.length) {
        const foundIds = new Set(bins.map((b) => b.id));
        const missing = binIds.filter((bid) => !foundIds.has(bid));
        throw new NotFoundException(
          `The following bins were not found: ${missing.join(', ')}`,
        );
      }

      if (user && user.role === UserRole.SUB_ADMIN) {
        for (const bin of bins) {
          assertDistrictJurisdiction(
            user,
            bin.district,
            bin.locationName,
            'assign bin to gateway',
          );
        }
      }

      await manager.update(SmartBin, { id: In(binIds) }, { gatewayId: id });
    });

    return this.findOne(id, user);
  }

  /**
   * Unassign a single bin from a gateway
   */
  async unassignBin(
    id: string,
    binId: string,
    user?: RequestUser,
  ): Promise<{ message: string }> {
    return await this.dataSource.transaction(async (manager) => {
      const gateway = await manager.findOne(Gateway, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!gateway) {
        throw new NotFoundException(`Gateway with ID '${id}' not found`);
      }

      if (user) {
        assertDistrictJurisdiction(
          user,
          gateway.district,
          gateway.locationName,
          'unassign bin from gateway',
        );
      }

      const bin = await manager.findOne(SmartBin, {
        where: { id: binId },
      });

      if (!bin) {
        throw new NotFoundException(`Bin with ID '${binId}' not found`);
      }

      if (bin.gatewayId !== id) {
        throw new BadRequestException(
          `Bin '${binId}' is not assigned to Gateway '${id}'`,
        );
      }

      await manager.update(SmartBin, { id: binId }, { gatewayId: null });

      return {
        message: `Bin '${bin.name}' successfully unassigned from Gateway '${gateway.name}'`,
      };
    });
  }

  /**
   * Record gateway heartbeat (via Gateway ID or EUI)
   */
  async recordHeartbeat(
    identifier: string,
    dto?: GatewayHeartbeatDto,
    lookupType?: 'id' | 'eui',
  ): Promise<Gateway> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        identifier,
      );

    const type = lookupType || (isUuid ? 'id' : 'eui');
    let gateway: Gateway | null = null;

    if (type === 'id') {
      gateway = await this.gatewayRepository.findOne({
        where: { id: identifier },
      });

      if (!gateway) {
        throw new NotFoundException(
          `Gateway with ID '${identifier}' not found`,
        );
      }

      // Reject requests where both identifiers are present but do not resolve to the same gateway
      if (dto?.eui && dto.eui.trim()) {
        if (gateway.eui.trim().toLowerCase() !== dto.eui.trim().toLowerCase()) {
          throw new BadRequestException(
            `Gateway EUI '${dto.eui}' in payload does not match gateway with ID '${identifier}'`,
          );
        }
      }
    } else {
      const eui = (dto?.eui && dto.eui.trim()) || identifier?.trim();
      if (!eui) {
        throw new BadRequestException('Gateway EUI is required');
      }

      gateway = await this.gatewayRepository.findOne({
        where: { eui },
      });

      if (!gateway) {
        throw new NotFoundException(`Gateway with EUI '${eui}' not found`);
      }
    }

    gateway.isOnline = true;
    gateway.lastSeenAt = new Date();

    const saved = await this.gatewayRepository.save(gateway);
    saved.isOnline = this.isGatewayOnline(saved);
    return saved;
  }

  /**
   * Manually update gateway online status
   */
  async updateStatus(
    id: string,
    isOnline: boolean,
    user?: RequestUser,
  ): Promise<Gateway> {
    const gateway = await this.gatewayRepository.findOne({ where: { id } });

    if (!gateway) {
      throw new NotFoundException(`Gateway with ID '${id}' not found`);
    }

    if (user) {
      assertDistrictJurisdiction(
        user,
        gateway.district,
        gateway.locationName,
        'update status of gateway',
      );
    }

    gateway.isOnline = isOnline;
    if (isOnline) {
      gateway.lastSeenAt = new Date();
    }

    const saved = await this.gatewayRepository.save(gateway);
    saved.isOnline = this.isGatewayOnline(saved);
    return saved;
  }
}
