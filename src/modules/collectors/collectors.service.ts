import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, In } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User, UserRole } from '../users/entities/user.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { Alert, AlertType } from '../alerts/entities/alert.entity';
import { CollectionLog } from './entities/collection_log.entity';
import { CreateCollectorDto } from './dto/create-collector.dto';
import { UpdateCollectorDto } from './dto/update-collector.dto';
import { CreateCollectionLogDto } from './dto/create-collection-log.dto';
import { QueryCollectionLogDto } from './dto/query-collection-log.dto';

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
  ) {}

  /**
   * Create a new Collector account (Super Admin only)
   */
  async createCollector(
    dto: CreateCollectorDto,
  ): Promise<Omit<User, 'passwordHash'>> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    const existing = await this.userRepository.findOne({
      where: { email: normalizedEmail },
    });
    if (existing) {
      throw new ConflictException('Email address is already in use');
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const collector = this.userRepository.create({
      name: dto.name,
      email: normalizedEmail,
      passwordHash,
      phone: dto.phone,
      location: dto.location || null,
      role: UserRole.COLLECTOR,
      isActive: true,
    });

    const savedCollector = await this.userRepository.save(collector);

    // Delete passwordHash from returned object
    delete (savedCollector as Partial<User>).passwordHash;
    return savedCollector;
  }

  /**
   * List all collectors
   */
  async findAllCollectors(
    search?: string,
    isActive?: boolean,
  ): Promise<User[]> {
    const query = this.userRepository
      .createQueryBuilder('user')
      .where('user.role = :role', { role: UserRole.COLLECTOR });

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
   * Find a single collector by ID
   */
  async findCollectorById(id: string): Promise<User> {
    const collector = await this.userRepository.findOne({
      where: { id, role: UserRole.COLLECTOR },
    });
    if (!collector) {
      throw new NotFoundException(`Collector with ID ${id} not found`);
    }
    return collector;
  }

  /**
   * Update collector information
   */
  async updateCollector(id: string, dto: UpdateCollectorDto): Promise<User> {
    const collector = await this.findCollectorById(id);

    if (dto.email) {
      // 👈 Normalize updated email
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
    if (dto.isActive !== undefined) collector.isActive = dto.isActive;

    return this.userRepository.save(collector);
  }

  /**
   * Delete collector account
   */
  async deleteCollector(id: string): Promise<{ message: string }> {
    const collector = await this.findCollectorById(id);
    await this.userRepository.remove(collector);
    return { message: `Collector with ID ${id} deleted successfully` };
  }

  /**
   * Record a new collection log event (Collector action)
   */
  async createCollectionLog(
    collectorId: string,
    dto: CreateCollectionLogDto,
  ): Promise<CollectionLog> {
    const bin = await this.binRepository.findOne({
      where: { id: dto.binId },
    });
    if (!bin) {
      throw new NotFoundException(`SmartBin with ID ${dto.binId} not found`);
    }

    // Execute log creation and bin status reset inside a single atomic transaction
    return this.dataSource.transaction(async (transactionalEntityManager) => {
      // 1. Fetch BinStatus inside transaction to snapshot fill level or reset status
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
          return existingLog;
        }
      }

      const fillLevelBefore =
        dto.fillLevelBefore ?? binStatus?.fillLevelPct ?? 0;

      // 2. Create and save the Collection Log
      const log = transactionalEntityManager.create(CollectionLog, {
        binId: dto.binId,
        collectorId,
        ownerId: bin.ownerId ?? null,
        fillLevelBefore,
        paidAmount: dto.paidAmount ?? null,
        idempotencyKey: dto.idempotencyKey ?? null,
        notes: dto.notes ?? null,
      });

      const savedLog = await transactionalEntityManager.save(log);

      // 3. Reset BinStatus within the same transaction
      if (binStatus) {
        binStatus.fillLevelPct = 0;
        binStatus.lastCollectedAt = new Date();

        if (
          binStatus.status !== BinStatusEnum.OFFLINE &&
          binStatus.status !== BinStatusEnum.MAINTENANCE
        ) {
          binStatus.status = BinStatusEnum.AVAILABLE;
        }

        await transactionalEntityManager.save(binStatus);
      }

      //4 . Resolve active BIN_FULL and BIN_WARNING alerts in the same transaction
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

      return savedLog;
    });
  }

  /**
   * Query collection logs
   */
  async findAllCollectionLogs(
    queryDto: QueryCollectionLogDto,
  ): Promise<CollectionLog[]> {
    const query = this.collectionLogRepository
      .createQueryBuilder('log')
      .leftJoinAndSelect('log.bin', 'bin')
      .leftJoin('log.collector', 'collector')
      .addSelect(['collector.id', 'collector.name', 'collector.email'])
      .leftJoin('log.owner', 'owner')
      .addSelect(['owner.id', 'owner.name']);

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
