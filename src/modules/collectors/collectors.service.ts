import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, In } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User, UserRole } from '../users/entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import {
  Alert,
  AlertType,
  getDefaultSeverityForType,
} from '../alerts/entities/alert.entity';
import { CollectionLog } from './entities/collection_log.entity';
import { CreateCollectorDto } from './dto/create-collector.dto';
import { UpdateCollectorDto } from './dto/update-collector.dto';
import { CreateCollectionLogDto } from './dto/create-collection-log.dto';
import { QueryCollectionLogDto } from './dto/query-collection-log.dto';
import {
  assertDistrictJurisdiction,
  buildDistrictWhereClause,
  isMatchingDistrict,
  toCanonicalDistrictId,
  extractDistrictFromLocation,
  toCanonicalDistrictName,
} from '../../common/utils/district-jurisdiction.util';
import { SystemSettingsService } from '../system-settings/system-settings.service';
import { WebsocketService } from '../websocket/websocket.service';

export interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
  district?: string | null;
}

@Injectable()
export class CollectorsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,
    @InjectRepository(BinStatus)
    private readonly binStatusRepository: Repository<BinStatus>,
    @InjectRepository(Alert)
    private readonly alertRepository: Repository<Alert>,
    @InjectRepository(CollectionLog)
    private readonly collectionLogRepository: Repository<CollectionLog>,
    private readonly websocketService: WebsocketService,
    @Optional()
    private readonly settingsService?: SystemSettingsService,
  ) {}

  /**
   * Create a new Collector account (Super Admin or Sub-Admin in district)
   */
  async createCollector(
    dto: CreateCollectorDto,
    user?: RequestUser,
  ): Promise<Omit<User, 'passwordHash'>> {
    let effectiveDistrict =
      dto.district?.trim() || extractDistrictFromLocation(dto.location);
    if (effectiveDistrict) {
      effectiveDistrict =
        toCanonicalDistrictName(effectiveDistrict) || effectiveDistrict;
    }

    if (user?.role === UserRole.SUB_ADMIN) {
      if (dto.district === null) {
        throw new ForbiddenException(
          'Forbidden: Sub-Administrators cannot set district to null',
        );
      }
      if (!effectiveDistrict && user.district) {
        effectiveDistrict = user.district.trim();
      }
      assertDistrictJurisdiction(
        user,
        effectiveDistrict,
        dto.location,
        'register collector account',
      );
    }

    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException('Email address is already in use');
    }

    await this.settingsService?.validatePassword(dto.password);

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const collector = this.userRepository.create({
      name: dto.name,
      email: normalizedEmail,
      passwordHash,
      phone: dto.phone,
      location: dto.location || null,
      district: effectiveDistrict || null,
      role: UserRole.COLLECTOR,
      isActive: true,
    });

    const savedCollector = await this.userRepository.save(collector);

    // Delete passwordHash from returned object
    delete (savedCollector as Partial<User>).passwordHash;
    return savedCollector;
  }

  /**
   * List all collectors (Scoped by district for Sub-Admin)
   */
  async findAllCollectors(
    search?: string,
    isActive?: boolean,
    user?: RequestUser,
  ): Promise<User[]> {
    const query = this.userRepository
      .createQueryBuilder('user')
      .where('user.role = :role', { role: UserRole.COLLECTOR });

    if (user?.role === UserRole.SUB_ADMIN) {
      const canonicalDistrict = toCanonicalDistrictId(user.district);
      const clause = buildDistrictWhereClause(
        'user.district',
        'subAdminDist',
        user.district,
      );
      if (clause && canonicalDistrict) {
        query.andWhere(
          `(${clause.sql} OR ((user.district IS NULL OR TRIM(user.district) = '') AND LOWER(TRIM(user.location)) IN (:...subAdminDist)))`,
          clause.params,
        );
      } else {
        query.andWhere('1 = 0');
      }
    }

    if (search) {
      query.andWhere(
        '(user.name ILIKE :search OR user.email ILIKE :search OR user.phone ILIKE :search)',
        { search: `%${search}%` },
      );
    }

    if (isActive !== undefined) {
      query.andWhere('user.isActive = :isActive', { isActive });
    }

    return query.orderBy('user.createdAt', 'DESC').getMany();
  }

  /**
   * Find a single collector by ID (Scoped by district for Sub-Admin)
   */
  async findCollectorById(id: string, user?: RequestUser): Promise<User> {
    const collector = await this.userRepository.findOne({
      where: { id, role: UserRole.COLLECTOR },
    });
    if (!collector) {
      throw new NotFoundException(`Collector with ID ${id} not found`);
    }

    if (user?.role === UserRole.SUB_ADMIN) {
      const collectorDistrict =
        collector.district || extractDistrictFromLocation(collector.location);
      if (!isMatchingDistrict(user.district, collectorDistrict)) {
        throw new NotFoundException(`Collector with ID ${id} not found`);
      }
    }

    return collector;
  }

  /**
   * Update collector information (Scoped by district for Sub-Admin)
   */
  async updateCollector(
    id: string,
    dto: UpdateCollectorDto,
    user?: RequestUser,
  ): Promise<User> {
    const collector = await this.findCollectorById(id, user);

    if (user) {
      const collectorDistrict =
        collector.district || extractDistrictFromLocation(collector.location);
      assertDistrictJurisdiction(
        user,
        collectorDistrict,
        collector.location,
        'update collector',
      );

      if (user.role === UserRole.SUB_ADMIN && dto.district !== undefined) {
        if (
          dto.district === null ||
          !isMatchingDistrict(user.district, dto.district)
        ) {
          throw new ForbiddenException(
            `Forbidden: You cannot transfer collector to a district outside your designated jurisdiction (${user.district})`,
          );
        }
      }
    }

    if (dto.email) {
      // Normalize updated email
      const normalizedEmail = dto.email.trim().toLowerCase();

      if (normalizedEmail !== collector.email) {
        const existing = await this.userRepository.findOne({
          where: { email: normalizedEmail },
        });
        if (existing) {
          throw new ConflictException('Email address is already in use');
        }
        collector.email = normalizedEmail;
      }
    }

    if (dto.name !== undefined) collector.name = dto.name;
    if (dto.phone !== undefined) collector.phone = dto.phone;
    if (dto.location !== undefined) collector.location = dto.location || null;
    if (dto.district !== undefined)
      collector.district = dto.district
        ? toCanonicalDistrictName(dto.district) || dto.district.trim()
        : null;
    if (dto.isActive !== undefined) collector.isActive = dto.isActive;

    return this.userRepository.save(collector);
  }

  /**
   * Delete collector account (Scoped by district for Sub-Admin)
   */
  async deleteCollector(
    id: string,
    user?: RequestUser,
  ): Promise<{ message: string }> {
    const collector = await this.findCollectorById(id, user);

    if (user) {
      const collectorDistrict =
        collector.district || extractDistrictFromLocation(collector.location);
      assertDistrictJurisdiction(
        user,
        collectorDistrict,
        collector.location,
        'delete collector',
      );
    }

    await this.userRepository.remove(collector);
    return { message: `Collector with ID ${id} deleted successfully` };
  }

  /**
   * Record a new collection log event (Collector, or Admin on behalf of a Collector)
   */
  async createCollectionLog(
    actor: RequestUser,
    dto: CreateCollectionLogDto,
  ): Promise<CollectionLog> {
    // 1. Determine effective collector ID and validate actor role
    let effectiveCollectorId: string;

    if (actor.role === UserRole.COLLECTOR) {
      if (dto.collectorId && dto.collectorId !== actor.userId) {
        throw new BadRequestException(
          'Collectors can only record collections for themselves',
        );
      }
      effectiveCollectorId = actor.userId;
    } else if (
      actor.role === UserRole.SUPER_ADMIN ||
      actor.role === UserRole.SUB_ADMIN
    ) {
      if (!dto.collectorId) {
        throw new BadRequestException(
          'collectorId is required when recording a collection on behalf of a collector',
        );
      }
      effectiveCollectorId = dto.collectorId;
    } else {
      throw new ForbiddenException(
        'You do not have permission to record collection logs',
      );
    }

    // Verify collector exists and has COLLECTOR role
    const collector = await this.userRepository.findOne({
      where: { id: effectiveCollectorId },
    });
    if (!collector || collector.role !== UserRole.COLLECTOR) {
      throw new NotFoundException(
        `Collector with ID "${effectiveCollectorId}" not found`,
      );
    }
    if (!collector.isActive) {
      throw new BadRequestException(
        `Collector "${collector.name}" is currently deactivated`,
      );
    }

    // 2. Validate bin exists
    const bin = await this.binRepository.findOne({
      where: { id: dto.binId },
    });
    if (!bin) {
      throw new NotFoundException(`SmartBin with ID ${dto.binId} not found`);
    }

    // Collectors may only collect bins assigned to their own district.
    // Admins may record a collection on behalf of a collector and are
    // governed by their own jurisdiction rules below.
    if (
      actor.role === UserRole.COLLECTOR &&
      !isMatchingDistrict(collector.district, bin.district)
    ) {
      throw new ForbiddenException(
        'Collectors can only collect bins in their assigned district',
      );
    }

    // 3. Enforce district jurisdiction for Sub-Admin
    assertDistrictJurisdiction(
      actor,
      bin.district,
      bin.locationName,
      'record collection for smart bin',
    );

    // 4. Execute log creation and bin status reset inside a single atomic transaction
    const result = await this.dataSource.transaction(
      async (transactionalEntityManager) => {
        // 4.1 Fetch BinStatus inside transaction to snapshot fill level or reset status
        const binStatus = await transactionalEntityManager.findOne(BinStatus, {
          where: { binId: dto.binId },
        });
        if (dto.idempotencyKey) {
          const existingLog = await transactionalEntityManager.findOne(
            CollectionLog,
            {
              where: { binId: dto.binId, idempotencyKey: dto.idempotencyKey },
            },
          );
          if (existingLog) {
            return {
              savedLog: existingLog,
              isReplay: true as const,
              ownerId: bin.ownerId ?? null,
              collectedAlert: null as Alert | null,
              statusAfter: binStatus?.status ?? null,
              fillAfter: binStatus?.fillLevelPct ?? null,
            };
          }
        }

        const fillLevelBefore =
          dto.fillLevelBefore ?? binStatus?.fillLevelPct ?? 0;

        // 4.2 Create and save the Collection Log
        const log = transactionalEntityManager.create(CollectionLog, {
          binId: dto.binId,
          collectorId: effectiveCollectorId,
          ownerId: bin.ownerId ?? null,
          fillLevelBefore,
          paidAmount: dto.paidAmount ?? null,
          idempotencyKey: dto.idempotencyKey ?? null,
          notes: dto.notes ?? null,
        });

        const savedLog = await transactionalEntityManager.save(log);

        // 4.3 Reset BinStatus within the same transaction
        let statusAfter: BinStatusEnum | null = binStatus?.status ?? null;
        let fillAfter: number | null = binStatus?.fillLevelPct ?? null;

        if (binStatus) {
          binStatus.fillLevelPct = 0;
          binStatus.lastCollectedAt = new Date();
          binStatus.recordedAt = new Date();

          if (
            binStatus.status !== BinStatusEnum.OFFLINE &&
            binStatus.status !== BinStatusEnum.MAINTENANCE
          ) {
            binStatus.status = BinStatusEnum.AVAILABLE;
          }

          await transactionalEntityManager.save(binStatus);
          statusAfter = binStatus.status;
          fillAfter = binStatus.fillLevelPct;
        }

        // 4.4 Resolve active BIN_FULL and BIN_WARNING alerts in the same transaction
        await transactionalEntityManager.update(
          Alert,
          {
            binId: dto.binId,
            isResolved: false,
            type: In([AlertType.BIN_FULL, AlertType.BIN_WARNING]),
          },
          {
            isResolved: true,
            resolvedAt: new Date(),
          },
        );

        // 4.5 Notify owner: bin was collected (stays unresolved for owner list)
        const binName = bin.name || dto.binId;
        const collectorName = collector.name || 'a collector';
        const noteSuffix =
          dto.notes && dto.notes.trim() ? ` Note: ${dto.notes.trim()}` : '';

        const collectedAlert = transactionalEntityManager.create(Alert, {
          binId: dto.binId,
          type: AlertType.BIN_COLLECTED,
          severity: getDefaultSeverityForType(AlertType.BIN_COLLECTED),
          message: `Bin "${binName}" was collected by ${collectorName}.${noteSuffix}`,
          isResolved: false,
          isAcknowledged: false,
          triggeredAt: new Date(),
        });
        const savedAlert =
          await transactionalEntityManager.save(collectedAlert);

        return {
          savedLog,
          isReplay: false as const,
          ownerId: bin.ownerId ?? null,
          collectedAlert: savedAlert,
          statusAfter,
          fillAfter,
        };
      },
    );

    // 5. After commit: live update owner UI (bin card + bell)
    // Skip emits on idempotent replay so we don't spam sockets
    if (!result.isReplay && result.ownerId) {
      this.websocketService.emitToOwner(result.ownerId, 'bin:updated', {
        binId: dto.binId,
        status: result.statusAfter,
        fillLevelPct: result.fillAfter,
        reason: 'collected',
      });

      if (result.collectedAlert) {
        this.websocketService.emitToOwner(result.ownerId, 'alert:created', {
          id: result.collectedAlert.id,
          binId: result.collectedAlert.binId,
          type: result.collectedAlert.type,
          severity: result.collectedAlert.severity,
          message: result.collectedAlert.message,
          isResolved: result.collectedAlert.isResolved,
          triggeredAt: result.collectedAlert.triggeredAt,
        });
      }

      this.websocketService.emitToOwner(result.ownerId, 'alerts-updated', {
        binId: dto.binId,
        reason: 'collected',
      });
    }

    return result.savedLog;
  }

  /**
   * Query collection logs
   */
  async findAllCollectionLogs(
    queryDto: QueryCollectionLogDto,
    user?: RequestUser,
  ): Promise<CollectionLog[]> {
    const query = this.collectionLogRepository
      .createQueryBuilder('log')
      .leftJoinAndSelect('log.bin', 'bin')
      .leftJoin('log.collector', 'collector')
      .addSelect([
        'collector.id',
        'collector.name',
        'collector.email',
        'collector.phone',
      ])
      .leftJoin('log.owner', 'owner')
      .addSelect(['owner.id', 'owner.name']);

    if (user?.role === UserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        user.district,
      );
      if (clause) {
        query.andWhere(clause.sql, clause.params);
      } else {
        query.andWhere('1 = 0');
      }
    }

    if (queryDto.binId) {
      query.andWhere('log.binId = :binId', { binId: queryDto.binId });
    }
    if (queryDto.collectorId) {
      query.andWhere('log.collectorId = :collectorId', {
        collectorId: queryDto.collectorId,
      });
    }
    if (queryDto.ownerId) {
      query.andWhere('log.ownerId = :ownerId', { ownerId: queryDto.ownerId });
    }

    return query.orderBy('log.collectedAt', 'DESC').getMany();
  }
}
