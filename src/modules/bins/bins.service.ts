import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SmartBin } from './entities/bin.entity';
import { CreateBinDto } from './dto/create-bin.dto';
import { UpdateBinDto } from './dto/update-bin.dto';
import { User, UserRole } from '../users/entities/user.entity';

interface RequestUser {
  userId: string;
  email: string;
  role: UserRole;
}

// DB column defaults (must match entity / migration)
const DEFAULT_WARNING_THRESHOLD = 80;
const DEFAULT_CRITICAL_THRESHOLD = 90;

@Injectable()
export class BinsService {
  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  private async assertDeviceEuiAvailable(
    deviceEui: string,
    excludeBinId?: string,
  ): Promise<void> {
    const existing = await this.binRepository.findOne({
      where: { deviceEui },
      withDeleted: true,
    });

    if (existing && existing.id !== excludeBinId) {
      throw new ConflictException(
        `A bin with device_eui "${deviceEui}" already exists`,
      );
    }
  }

  private assertThresholdOrder(
    warning?: number | null,
    critical?: number | null,
  ): void {
    if (warning != null && critical != null && warning > critical) {
      throw new BadRequestException(
        'warningThreshold cannot be greater than criticalThreshold',
      );
    }
  }

  /** Translate common Postgres constraint errors */
  private handleDbError(error: unknown): never {
    const err = error as { code?: string };
    // Unique violation
    if (err?.code === '23505') {
      throw new ConflictException('A bin with this device_eui already exists');
    }
    // Foreign key violation
    if (err?.code === '23503') {
      throw new BadRequestException('Invalid ownerId: user does not exist');
    }
    throw error;
  }

  async create(dto: CreateBinDto): Promise<SmartBin> {
    const owner = await this.userRepository.findOne({
      where: { id: dto.ownerId },
    });
    if (!owner) {
      throw new BadRequestException(
        `Invalid ownerId: user "${dto.ownerId}" does not exist`,
      );
    }
    if (owner.role !== UserRole.OWNER) {
      throw new BadRequestException(
        `Invalid ownerId: user "${dto.ownerId}" does not have the OWNER role`,
      );
    }

    await this.assertDeviceEuiAvailable(dto.deviceEui);

    const warning = dto.warningThreshold ?? DEFAULT_WARNING_THRESHOLD;
    const critical = dto.criticalThreshold ?? DEFAULT_CRITICAL_THRESHOLD;
    this.assertThresholdOrder(warning, critical);

    const bin = this.binRepository.create({
      ...dto,
      warningThreshold: warning,
      criticalThreshold: critical,
    });

    try {
      return await this.binRepository.save(bin);
    } catch (error) {
      this.handleDbError(error);
    }
  }

  async findAllForUser(user: RequestUser): Promise<SmartBin[]> {
    const where =
      user.role === UserRole.SUPER_ADMIN ? {} : { ownerId: user.userId };

    return this.binRepository.find({
      where,
      relations: { status: true },
      order: { createdAt: 'DESC' },
    });
  }

  async findOneForUser(id: string, user: RequestUser): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({
      where: { id },
      relations: { status: true },
    });

    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (user.role !== UserRole.SUPER_ADMIN && bin.ownerId !== user.userId) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    return bin;
  }

  async update(id: string, dto: UpdateBinDto): Promise<SmartBin> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }

    if (dto.deviceEui) {
      await this.assertDeviceEuiAvailable(dto.deviceEui, id);
    }

    const warning = dto.warningThreshold ?? bin.warningThreshold;
    const critical = dto.criticalThreshold ?? bin.criticalThreshold;
    this.assertThresholdOrder(warning, critical);

    Object.assign(bin, dto);

    try {
      return await this.binRepository.save(bin);
    } catch (error) {
      this.handleDbError(error);
    }
  }

  async remove(id: string): Promise<void> {
    const bin = await this.binRepository.findOne({ where: { id } });
    if (!bin) {
      throw new NotFoundException(`Bin with id "${id}" not found`);
    }
    await this.binRepository.softDelete(id);
  }
}
