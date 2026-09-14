import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SensorReading } from './entities/sensor-reading.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { UserRole } from '../users/entities/user.entity';
import { CreateSensorReadingDto } from './dto/create-sensor-reading.dto';
import { QuerySensorReadingsDto } from './dto/query-sensor-readings.dto';
import { BinsService, RequestUser } from '../bins/bins.service';
import {
  buildDistrictWhereClause,
  isMatchingDistrict,
} from '../../common/utils/district-jurisdiction.util';

export interface PaginatedSensorReadings {
  data: SensorReading[];
  meta: {
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

@Injectable()
export class SensorReadingsService {
  constructor(
    @InjectRepository(SensorReading)
    private readonly readingRepo: Repository<SensorReading>,

    @InjectRepository(SmartBin)
    private readonly binRepo: Repository<SmartBin>,

    private readonly binsService: BinsService,
  ) {}

  /**
   * Create via bins simulator (history + status + alerts).
   * Keep simulateSensorReading in bins — do not delete it.
   */
  async create(
    dto: CreateSensorReadingDto,
    user: RequestUser,
  ): Promise<SmartBin> {
    return this.binsService.simulateSensorReading(
      dto.binId,
      user,
      dto.fillLevelPct,
      dto.batteryPct,
      dto.rssi,
      dto.snr,
    );
  }

  async findAll(
    query: QuerySensorReadingsDto,
    user: RequestUser,
  ): Promise<PaginatedSensorReadings> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const skip = (page - 1) * limit;

    const qb = this.readingRepo
      .createQueryBuilder('r')
      .leftJoinAndSelect('r.bin', 'bin')
      .orderBy('r.recordedAt', 'DESC')
      .skip(skip)
      .take(limit);

    // Owner: own bins only
    if (user.role === UserRole.OWNER) {
      qb.andWhere('bin.ownerId = :ownerId', { ownerId: user.userId });
    }

    // Sub-Admin: district jurisdiction only
    if (user.role === UserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminDist',
        user.district,
      );
      if (clause) {
        qb.andWhere(clause.sql, clause.params);
      } else {
        qb.andWhere('1 = 0');
      }
    }

    if (query.binId) {
      await this.assertCanAccessBin(query.binId, user);
      qb.andWhere('r.binId = :binId', { binId: query.binId });
    }

    if (query.from) {
      qb.andWhere('r.recordedAt >= :from', { from: new Date(query.from) });
    }
    if (query.to) {
      qb.andWhere('r.recordedAt <= :to', { to: new Date(query.to) });
    }

    const [data, total] = await qb.getManyAndCount();

    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async findOne(id: string, user: RequestUser): Promise<SensorReading> {
    const reading = await this.readingRepo.findOne({
      where: { id },
      relations: { bin: true },
    });

    if (!reading) {
      throw new NotFoundException(`Sensor reading "${id}" not found`);
    }

    await this.assertCanAccessBin(reading.binId, user, reading.bin);

    return reading;
  }

  async findByBin(
    binId: string,
    user: RequestUser,
    limit = 50,
  ): Promise<SensorReading[]> {
    // Reuses owner + sub-admin district checks from bins
    await this.binsService.findOneForUser(binId, user);

    const take = Math.min(Math.max(Math.trunc(limit), 1), 200);

    return this.readingRepo.find({
      where: { binId },
      order: { recordedAt: 'DESC' },
      take,
    });
  }

  /** Owner / Sub-Admin scope checks shared by list + detail */
  private async assertCanAccessBin(
    binId: string,
    user: RequestUser,
    bin?: SmartBin | null,
  ): Promise<SmartBin> {
    const resolved =
      bin ??
      (await this.binRepo.findOne({
        where: { id: binId },
      }));

    if (!resolved) {
      throw new NotFoundException(`Bin "${binId}" not found`);
    }

    if (user.role === UserRole.OWNER && resolved.ownerId !== user.userId) {
      throw new NotFoundException(`Bin "${binId}" not found`);
    }

    if (user.role === UserRole.SUB_ADMIN) {
      if (
        !isMatchingDistrict(
          user.district,
          resolved.district,
          resolved.locationName,
        )
      ) {
        throw new NotFoundException(`Bin "${binId}" not found`);
      }
    }

    return resolved;
  }
}
