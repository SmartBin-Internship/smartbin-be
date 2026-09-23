import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  FindOptionsSelect,
  In,
  Repository,
  DataSource,
  EntityManager,
} from 'typeorm';
import { promises as fs } from 'fs';
import * as path from 'path';
import { User, UserRole } from './entities/user.entity';
import { UserLoginEvent } from './entities/user-login-event.entity';
import { SmartBin } from '../bins/entities/bin.entity';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { CreateOwnerDto } from './dto/create-owner.dto';
import { UpdateOwnerDto } from './dto/update-owner.dto';
import { ResetOwnerPasswordDto } from './dto/reset-owner-password.dto';
import { ToggleOwnerStatusDto } from './dto/toggle-owner-status.dto';
import { AssignBinsDto } from './dto/assign-bins.dto';
import * as bcrypt from 'bcrypt';
import {
  assertDistrictJurisdiction,
  buildDistrictWhereClause,
  getCanonicalDistrictVariants,
  isMatchingDistrict,
  toCanonicalDistrictId,
  extractDistrictFromLocation,
  toCanonicalDistrictName,
  RequestUserWithDistrict,
} from '../../common/utils/district-jurisdiction.util';
import { UserRole as CommonUserRole } from '../../common/enums/role.enum';

const SAFE_FIELDS: FindOptionsSelect<User> = {
  id: true,
  name: true,
  email: true,
  role: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  avatar_url: true,
  phone: true,
  location: true,
  district: true,
};

export interface OwnerDetailsResponse {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  isActive: boolean;
  avatar_url?: string | null;
  location?: string | null;
  district?: string | null;
  createdAt: Date;
  updatedAt: Date;
  smartBinCount: number;
  smartBins: Array<{
    id: string;
    name: string;
    deviceEui: string;
    locationName: string;
    latitude?: number | null;
    longitude?: number | null;
  }>;
}

import { SystemSettingsService } from '../system-settings/system-settings.service';

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,

    @InjectRepository(UserLoginEvent)
    private readonly loginEventRepository: Repository<UserLoginEvent>,

    @Optional()
    private readonly dataSource?: DataSource,

    @Optional()
    private readonly settingsService?: SystemSettingsService,
  ) {}

  async create(createUserDto: CreateUserDto): Promise<User> {
    const email = createUserDto.email.trim().toLowerCase();

    const existingUser = await this.userRepository.findOne({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    if (createUserDto.role === UserRole.SUB_ADMIN) {
      const assignedDistrict =
        createUserDto.district?.trim() || createUserDto.location?.trim();
      if (!assignedDistrict) {
        throw new BadRequestException(
          'A designated municipal district jurisdiction (e.g. Daun Penh, Chamkar Mon) is required when creating a Sub-Administrator',
        );
      }
    }

    await this.settingsService?.validatePassword(createUserDto.password);

    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    let finalDistrict = createUserDto.district?.trim() || null;
    if (finalDistrict) {
      finalDistrict = toCanonicalDistrictName(finalDistrict) || finalDistrict;
    } else if (createUserDto.location) {
      finalDistrict = extractDistrictFromLocation(createUserDto.location);
    }

    const user = this.userRepository.create({
      name: createUserDto.name,
      email,
      passwordHash: hashedPassword,
      role: createUserDto.role,
      phone: createUserDto.phone || null,
      avatar_url: createUserDto.avatar_url || null,
      location: createUserDto.location || null,
      district: finalDistrict,
    });

    const savedUser = await this.userRepository.save(user);

    return this.userRepository.findOne({
      where: { id: savedUser.id },
      select: SAFE_FIELDS,
    }) as Promise<User>;
  }

  /**
   * Helper to verify if a user/owner belongs to a Sub-Admin's district jurisdiction
   */
  async isUserInSubAdminDistrict(
    userId: string,
    subAdminDistrict?: string | null,
  ): Promise<boolean> {
    const canonical = toCanonicalDistrictId(subAdminDistrict);
    if (!canonical) return false;
    const variants = getCanonicalDistrictVariants(subAdminDistrict);

    const user = await this.userRepository.findOne({
      where: { id: userId },
      relations: { smartBins: true },
    });
    if (!user) return false;
    if (
      user.role === UserRole.SUPER_ADMIN ||
      user.role === UserRole.SUB_ADMIN
    ) {
      return false;
    }

    const userDist = toCanonicalDistrictId(user.district);
    if (userDist) {
      // If the owner has an explicitly assigned district, it strictly governs jurisdiction.
      // An in-district SmartBin must not override an owner's explicitly different district.
      return variants.includes(userDist);
    }

    const userLoc = toCanonicalDistrictId(user.location);
    if (userLoc && variants.includes(userLoc)) {
      return true;
    }

    if (
      user.smartBins &&
      user.smartBins.some(
        (b) =>
          !b.deletedAt &&
          toCanonicalDistrictId(b.district) &&
          variants.includes(toCanonicalDistrictId(b.district)!),
      )
    ) {
      return true;
    }

    return false;
  }

  async findAll(currentUser?: RequestUserWithDistrict): Promise<User[]> {
    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const canonicalDistrict = toCanonicalDistrictId(currentUser.district);
      if (!canonicalDistrict) {
        return [];
      }
      const variants = getCanonicalDistrictVariants(currentUser.district);
      const query = this.userRepository
        .createQueryBuilder('user')
        .where('user.role NOT IN (:...excludedRoles)', {
          excludedRoles: [UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN],
        })
        .andWhere(
          "(LOWER(TRIM(user.district)) IN (:...variants) OR ((user.district IS NULL OR TRIM(user.district) = '') AND (LOWER(TRIM(user.location)) IN (:...variants) OR EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.owner_id = user.id AND sb.deleted_at IS NULL AND LOWER(TRIM(sb.district)) IN (:...variants)))))",
          { variants },
        )
        .select(Object.keys(SAFE_FIELDS).map((col) => `user.${col}`));
      return query.getMany();
    }

    return this.userRepository.find({
      select: SAFE_FIELDS,
    });
  }

  async findOne(
    id: string,
    currentUser?: RequestUserWithDistrict,
  ): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id },
      select: SAFE_FIELDS,
    });
    if (!user) {
      throw new NotFoundException(`User ID "${id}" not found`);
    }

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      if (
        user.role === UserRole.SUPER_ADMIN ||
        (user.role === UserRole.SUB_ADMIN && user.id !== currentUser.userId)
      ) {
        throw new NotFoundException(`User ID "${id}" not found`);
      }
      if (user.id !== currentUser.userId) {
        const inDistrict = await this.isUserInSubAdminDistrict(
          id,
          currentUser.district,
        );
        if (!inDistrict) {
          throw new ForbiddenException(
            `Forbidden: You do not have permission to view users outside your designated district (${currentUser.district})`,
          );
        }
      }
    }

    return user;
  }

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email: email.trim().toLowerCase() },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        passwordHash: true,
        district: true,
        location: true,
        avatar_url: true,
        phone: true,
      },
    });
  }

  async getProfile(userId: string): Promise<User> {
    return this.findOne(userId);
  }

  async recordLoginEvent(params: {
    userId: string;
    ipAddress?: string | null;
    userAgent?: string | null;
    success: boolean;
  }): Promise<void> {
    const row = this.loginEventRepository.create({
      userId: params.userId,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      success: params.success,
    });
    await this.loginEventRepository.save(row);
  }

  async getMyLoginHistory(
    userId: string,
    limit = 20,
  ): Promise<UserLoginEvent[]> {
    const take = Math.min(Math.max(Number(limit) || 20, 1), 50);
    return this.loginEventRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
      take,
    });
  }

  async updateProfile(
    userId: string,
    updateProfileDto: UpdateProfileDto,
  ): Promise<User> {
    const user = await this.userRepository.findOne({ where: { id: userId } });

    if (!user) {
      throw new NotFoundException('User profile not found');
    }

    if (updateProfileDto.email) {
      const normalizedEmail = updateProfileDto.email.trim().toLowerCase();
      if (normalizedEmail !== user.email) {
        const existingUser = await this.userRepository.findOne({
          where: { email: normalizedEmail },
        });
        if (existingUser) {
          throw new ConflictException(
            'Email is already in use by another account',
          );
        }
        user.email = normalizedEmail;
      }
    }

    if (updateProfileDto.name) {
      user.name = updateProfileDto.name.trim();
    }

    if (updateProfileDto.avatar_url !== undefined) {
      user.avatar_url = updateProfileDto.avatar_url || null;
    }

    if (updateProfileDto.phone !== undefined) {
      user.phone = updateProfileDto.phone || null;
    }

    await this.userRepository.save(user);

    return this.findOne(userId);
  }

  /**
   * Save uploaded avatar to disk and update user.avatar_url
   * Used by POST /users/profile/avatar (multer)
   *
   * - Stores relative URL `/uploads/avatars/...` (no localhost in DB)
   * - Validates real image bytes (magic header), not only Content-Type
   * - Deletes new file if DB save fails
   * - Removes previous managed avatar only if filename is owned by this user
   *   (prefix = `${userId}-`) so a forged paste-link cannot delete others' files
   */
  async uploadAvatar(userId: string, file: Express.Multer.File): Promise<User> {
    if (!file?.path) {
      throw new BadRequestException('Avatar file is required');
    }

    const removeFile = async (filePath: string | undefined) => {
      if (!filePath) return;
      try {
        await fs.unlink(filePath);
      } catch {
        // ignore missing file
      }
    };

    try {
      const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
      if (!allowed.includes(file.mimetype)) {
        await removeFile(file.path);
        throw new BadRequestException(
          'Only JPEG, PNG, WebP, or GIF images are allowed',
        );
      }

      const maxBytes = 2 * 1024 * 1024; // 2 MB
      if (file.size > maxBytes) {
        await removeFile(file.path);
        throw new BadRequestException('Avatar must be 2MB or smaller');
      }

      // Validate real image content (magic bytes), not only client MIME
      const header = Buffer.alloc(12);
      const fh = await fs.open(file.path, 'r');
      try {
        await fh.read(header, 0, 12, 0);
      } finally {
        await fh.close();
      }

      const isJpeg =
        header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
      const isPng =
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47;
      const isGif =
        header[0] === 0x47 &&
        header[1] === 0x49 &&
        header[2] === 0x46 &&
        header[3] === 0x38;
      const isWebp =
        header[0] === 0x52 &&
        header[1] === 0x49 &&
        header[2] === 0x46 &&
        header[3] === 0x46 &&
        header[8] === 0x57 &&
        header[9] === 0x45 &&
        header[10] === 0x42 &&
        header[11] === 0x50;

      if (!isJpeg && !isPng && !isGif && !isWebp) {
        await removeFile(file.path);
        throw new BadRequestException(
          'File content is not a valid JPEG, PNG, WebP, or GIF image',
        );
      }

      // Relative path — works locally and in deploy without a domain.
      // Absolute URL only when APP_PUBLIC_URL is set and is NOT localhost.
      const publicBase = process.env.APP_PUBLIC_URL?.replace(/\/$/, '');
      const relativePath = `/uploads/avatars/${file.filename}`;
      const avatarUrl =
        publicBase && !/localhost|127\.0\.0\.1/i.test(publicBase)
          ? `${publicBase}${relativePath}`
          : relativePath;

      const user = await this.userRepository.findOne({ where: { id: userId } });
      if (!user) {
        await removeFile(file.path);
        throw new NotFoundException('User profile not found');
      }

      const previousUrl = user.avatar_url;

      user.avatar_url = avatarUrl;
      try {
        await this.userRepository.save(user);
      } catch (err) {
        await removeFile(file.path);
        throw err;
      }

      // Only delete previous file if it is a managed local avatar owned by this user
      // Filename pattern from multer: `${userId}-${Date.now()}${ext}`
      if (previousUrl) {
        const prevName = previousUrl.split('/').pop();
        const isManagedLocal =
          !!prevName &&
          (previousUrl.startsWith('/uploads/avatars/') ||
            previousUrl.includes('/uploads/avatars/'));
        const ownedByCurrentUser =
          !!prevName && prevName.startsWith(`${userId}-`);

        if (
          isManagedLocal &&
          ownedByCurrentUser &&
          prevName !== file.filename
        ) {
          const prevPath = path.join(
            process.cwd(),
            'uploads',
            'avatars',
            prevName,
          );
          await removeFile(prevPath);
        }
      }

      return this.findOne(userId);
    } catch (err) {
      if (
        err instanceof BadRequestException ||
        err instanceof NotFoundException
      ) {
        throw err;
      }
      await removeFile(file.path);
      throw err;
    }
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
  ): Promise<{ message: string }> {
    const user = await this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where('user.id = :id', { id: userId })
      .getOne();

    if (!user) {
      throw new NotFoundException('User profile not found');
    }

    const isMatch = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isMatch) {
      throw new BadRequestException('Incorrect current password');
    }

    const isSamePassword = await bcrypt.compare(
      dto.newPassword,
      user.passwordHash,
    );
    if (isSamePassword) {
      throw new BadRequestException(
        'New password cannot be the same as your current password',
      );
    }

    await this.settingsService?.validatePassword(dto.newPassword);

    user.passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepository.save(user);

    await this.settingsService?.resetFailedLogins(user.email);

    return { message: 'Password changed successfully' };
  }

  // ==========================================
  // ADMIN — OWNER MANAGEMENT METHODS
  // ==========================================

  /**
   * Register a new Owner account (Super Admin or Sub-Admin within district)
   */
  async createOwner(
    dto: CreateOwnerDto,
    currentUser?: RequestUserWithDistrict,
  ): Promise<User> {
    const email = dto.email.trim().toLowerCase();

    const existingUser = await this.userRepository.findOne({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    let effectiveLocation = dto.location?.trim() || null;
    const rawDist =
      dto.district?.trim() || extractDistrictFromLocation(effectiveLocation);
    let effectiveDistrict = rawDist
      ? toCanonicalDistrictName(rawDist) || rawDist
      : null;

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      if (dto.district === null) {
        throw new ForbiddenException(
          'Forbidden: Sub-Administrators cannot set district to null',
        );
      }
      const subAdminDistrict = currentUser.district?.trim();
      if (!subAdminDistrict) {
        throw new ForbiddenException(
          'Sub-Administrator does not have an assigned district jurisdiction',
        );
      }
      if (
        effectiveDistrict &&
        !isMatchingDistrict(subAdminDistrict, effectiveDistrict)
      ) {
        throw new ForbiddenException(
          `Forbidden: You do not have permission to create an owner outside your designated district (${subAdminDistrict})`,
        );
      }
      effectiveDistrict =
        toCanonicalDistrictName(subAdminDistrict) || subAdminDistrict;
      effectiveLocation = effectiveLocation || subAdminDistrict;
    }

    await this.settingsService?.validatePassword(dto.password);

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    const owner = this.userRepository.create({
      name: dto.name.trim(),
      email,
      passwordHash: hashedPassword,
      role: UserRole.OWNER,
      phone: dto.phone || null,
      avatar_url: dto.avatar_url || null,
      location: effectiveLocation,
      district: effectiveDistrict,
      isActive: true,
    });

    const savedOwner = await this.userRepository.save(owner);
    return this.findOne(savedOwner.id, currentUser);
  }

  /**
   * List all Owners with assigned bin counts and details (Super Admin and Sub-Admin)
   */
  async findAllOwners(
    search?: string,
    isActive?: boolean,
    currentUser?: RequestUserWithDistrict,
  ): Promise<OwnerDetailsResponse[]> {
    const query = this.userRepository
      .createQueryBuilder('user')
      .where('user.role = :role', { role: UserRole.OWNER });

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const canonicalDistrict = toCanonicalDistrictId(currentUser.district);
      const variants = getCanonicalDistrictVariants(currentUser.district);
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminBinDist',
        currentUser.district,
      );
      if (clause && canonicalDistrict) {
        query.leftJoinAndSelect(
          'user.smartBins',
          'bin',
          `bin.deletedAt IS NULL AND ${clause.sql}`,
          clause.params,
        );
        query.andWhere(
          "(LOWER(TRIM(user.district)) IN (:...subAdminDist) OR ((user.district IS NULL OR TRIM(user.district) = '') AND (LOWER(TRIM(user.location)) IN (:...subAdminDist) OR EXISTS (SELECT 1 FROM smart_bins sb WHERE sb.owner_id = user.id AND sb.deleted_at IS NULL AND LOWER(TRIM(sb.district)) IN (:...subAdminDist)))))",
          {
            subAdminDist: variants,
          },
        );
      } else {
        query.leftJoinAndSelect(
          'user.smartBins',
          'bin',
          'bin.deletedAt IS NULL AND 1 = 0',
        );
        query.andWhere('1 = 0');
      }
    } else {
      query.leftJoinAndSelect('user.smartBins', 'bin', 'bin.deletedAt IS NULL');
    }

    if (isActive !== undefined) {
      query.andWhere('user.isActive = :isActive', { isActive });
    }

    if (search) {
      const term = `%${search.trim().toLowerCase()}%`;
      query.andWhere(
        '(LOWER(user.name) LIKE :term OR LOWER(user.email) LIKE :term OR LOWER(user.phone) LIKE :term)',
        { term },
      );
    }

    query.orderBy('user.createdAt', 'DESC');
    const owners = await query.getMany();

    return owners.map((owner) => ({
      id: owner.id,
      name: owner.name,
      email: owner.email,
      phone: owner.phone,
      role: owner.role,
      isActive: owner.isActive,
      avatar_url: owner.avatar_url,
      location: owner.location,
      district: owner.district || null,
      createdAt: owner.createdAt,
      updatedAt: owner.updatedAt,
      smartBinCount: owner.smartBins ? owner.smartBins.length : 0,
      smartBins: owner.smartBins
        ? owner.smartBins.map((bin) => ({
            id: bin.id,
            name: bin.name,
            deviceEui: bin.deviceEui,
            locationName: bin.locationName,
          }))
        : [],
    }));
  }

  /**
   * Get specific Owner details including full assigned SmartBins list (Super Admin and Sub-Admin)
   */
  async findOwnerById(
    id: string,
    currentUser?: RequestUserWithDistrict,
  ): Promise<OwnerDetailsResponse> {
    const rawOwner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
      relations: { smartBins: true },
    });

    if (!rawOwner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const variants = getCanonicalDistrictVariants(currentUser.district);
      const ownerDist = toCanonicalDistrictId(rawOwner.district);
      const ownerLoc = toCanonicalDistrictId(rawOwner.location);
      const hasBinInDistrict =
        rawOwner.smartBins &&
        rawOwner.smartBins.some(
          (b) =>
            !b.deletedAt &&
            toCanonicalDistrictId(b.district) &&
            variants.includes(toCanonicalDistrictId(b.district)!),
        );
      const inDistrict = ownerDist
        ? variants.includes(ownerDist)
        : (ownerLoc && variants.includes(ownerLoc)) || hasBinInDistrict;

      if (
        !inDistrict &&
        (rawOwner.district ||
          rawOwner.location ||
          (rawOwner.smartBins && rawOwner.smartBins.length > 0))
      ) {
        throw new ForbiddenException(
          `Forbidden: You do not have permission to view owners outside your designated district (${currentUser.district})`,
        );
      }
    }

    const query = this.userRepository
      .createQueryBuilder('user')
      .where('user.id = :id AND user.role = :role', {
        id,
        role: UserRole.OWNER,
      });

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const clause = buildDistrictWhereClause(
        'bin.district',
        'subAdminBinDist',
        currentUser.district,
      );
      if (clause) {
        query.leftJoinAndSelect(
          'user.smartBins',
          'bin',
          `bin.deletedAt IS NULL AND ${clause.sql}`,
          clause.params,
        );
      } else {
        query.leftJoinAndSelect(
          'user.smartBins',
          'bin',
          'bin.deletedAt IS NULL AND 1 = 0',
        );
      }
    } else {
      query.leftJoinAndSelect('user.smartBins', 'bin', 'bin.deletedAt IS NULL');
    }

    const owner = await query.getOne();

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    return {
      id: owner.id,
      name: owner.name,
      email: owner.email,
      phone: owner.phone,
      role: owner.role,
      isActive: owner.isActive,
      avatar_url: owner.avatar_url,
      location: owner.location,
      district: owner.district || null,
      createdAt: owner.createdAt,
      updatedAt: owner.updatedAt,
      smartBinCount: owner.smartBins ? owner.smartBins.length : 0,
      smartBins: owner.smartBins
        ? owner.smartBins.map((bin) => ({
            id: bin.id,
            name: bin.name,
            deviceEui: bin.deviceEui,
            locationName: bin.locationName,
            latitude: bin.latitude != null ? Number(bin.latitude) : null,
            longitude: bin.longitude != null ? Number(bin.longitude) : null,
          }))
        : [],
    };
  }

  /**
   * Update Owner details (Super Admin or Sub-Admin within district)
   */
  async updateOwner(
    id: string,
    dto: UpdateOwnerDto,
    currentUser?: RequestUserWithDistrict,
  ): Promise<User> {
    const owner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const inDistrict = await this.isUserInSubAdminDistrict(
        id,
        currentUser.district,
      );
      if (!inDistrict) {
        throw new ForbiddenException(
          `Forbidden: You do not have permission to modify owners outside your designated district (${currentUser.district})`,
        );
      }
      if (dto.location !== undefined) {
        if (
          dto.location === null ||
          !isMatchingDistrict(currentUser.district, dto.location)
        ) {
          throw new ForbiddenException(
            `Forbidden: You do not have permission to move an owner outside your designated district (${currentUser.district})`,
          );
        }
      }
    }

    if (dto.email) {
      const normalizedEmail = dto.email.trim().toLowerCase();
      if (normalizedEmail !== owner.email) {
        const existing = await this.userRepository.findOne({
          where: { email: normalizedEmail },
        });
        if (existing) {
          throw new ConflictException(
            'Email is already in use by another account',
          );
        }
        owner.email = normalizedEmail;
      }
    }

    if (dto.name !== undefined) owner.name = dto.name.trim();
    if (dto.phone !== undefined) owner.phone = dto.phone || null;
    if (dto.avatar_url !== undefined) owner.avatar_url = dto.avatar_url || null;
    if (dto.location !== undefined) {
      owner.location = dto.location || null;
      if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
        owner.district =
          toCanonicalDistrictName(currentUser.district) ||
          currentUser.district ||
          null;
      }
    }
    if (dto.isActive !== undefined) owner.isActive = dto.isActive;

    await this.userRepository.save(owner);
    return this.findOne(id, currentUser);
  }

  /**
   * Activate or deactivate an Owner account (Super Admin or Sub-Admin within district)
   */
  async toggleOwnerStatus(
    id: string,
    dto: ToggleOwnerStatusDto,
    currentUser?: RequestUserWithDistrict,
  ): Promise<User> {
    const owner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const inDistrict = await this.isUserInSubAdminDistrict(
        id,
        currentUser.district,
      );
      if (!inDistrict) {
        throw new ForbiddenException(
          `Forbidden: You do not have permission to modify owners outside your designated district (${currentUser.district})`,
        );
      }
    }

    owner.isActive = dto.isActive;
    await this.userRepository.save(owner);
    return this.findOne(id, currentUser);
  }

  /**
   * Reset Owner password (Super Admin only)
   */
  async resetOwnerPassword(
    id: string,
    dto: ResetOwnerPasswordDto,
  ): Promise<{ message: string }> {
    const owner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    await this.settingsService?.validatePassword(dto.newPassword);

    owner.passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepository.save(owner);

    await this.settingsService?.resetFailedLogins(owner.email);

    return { message: 'Owner password reset successfully' };
  }

  /**
   * Assign or reassign SmartBins to an Owner (Super Admin and Sub-Admin)
   */
  async assignBinsToOwner(
    ownerId: string,
    dto: AssignBinsDto,
    currentUser?: RequestUserWithDistrict,
  ): Promise<{ message: string; assignedCount: number; bins: any[] }> {
    const owner = await this.userRepository.findOne({
      where: { id: ownerId, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${ownerId}" not found`);
    }

    if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
      const inDistrict = await this.isUserInSubAdminDistrict(
        ownerId,
        currentUser.district,
      );
      if (!inDistrict) {
        throw new ForbiddenException(
          `Forbidden: You do not have permission to assign bins to owners outside your designated district (${currentUser.district})`,
        );
      }
    }

    if (dto.binIds.length > 0) {
      const executeTransaction = this.dataSource
        ? (cb: (manager: EntityManager) => Promise<void>) =>
            this.dataSource!.transaction(cb)
        : (cb: (manager: EntityManager) => Promise<void>) =>
            this.userRepository.manager.transaction(cb);

      await executeTransaction(async (manager: EntityManager) => {
        const bins: SmartBin[] = await manager.findBy(SmartBin, {
          id: In(dto.binIds),
        });
        if (bins.length !== dto.binIds.length) {
          const foundIds = new Set(bins.map((b) => b.id));
          const missing = dto.binIds.filter((bid) => !foundIds.has(bid));
          throw new BadRequestException(
            `One or more SmartBin IDs were not found in the database: ${missing.join(', ')}`,
          );
        }
        for (const bin of bins) {
          if (currentUser) {
            assertDistrictJurisdiction(
              currentUser,
              bin.district,
              bin.locationName,
              'reassign smart bin',
            );
          }
          bin.ownerId = ownerId;
        }
        await manager.save(SmartBin, bins);
      });
    }

    const updatedOwner = await this.findOwnerById(ownerId, currentUser);
    return {
      message: `Successfully assigned ${dto.binIds.length} SmartBin(s) to ${owner.name}`,
      assignedCount: dto.binIds.length,
      bins: updatedOwner.smartBins,
    };
  }

  /**
   * Delete Owner account (Super Admin or Sub-Admin within district)
   * Unassigns all SmartBins linked to this owner before deletion.
   */
  async deleteOwner(
    id: string,
    currentUser?: RequestUserWithDistrict,
  ): Promise<{ message: string }> {
    return this.userRepository.manager.transaction(
      async (transactionalEntityManager) => {
        const owner = await this.userRepository.findOne({
          where: { id, role: UserRole.OWNER },
        });

        if (!owner) {
          throw new NotFoundException(`Owner with ID "${id}" not found`);
        }

        if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
          const inDistrict = await this.isUserInSubAdminDistrict(
            id,
            currentUser.district,
          );
          if (!inDistrict) {
            throw new ForbiddenException(
              `Forbidden: You do not have permission to delete owners outside your designated district (${currentUser.district})`,
            );
          }
        }

        // Check if owner has assigned bins
        const assignedBinCount = await transactionalEntityManager.count(
          SmartBin,
          {
            where: { ownerId: id },
            withDeleted: true,
          },
        );

        if (assignedBinCount > 0) {
          throw new BadRequestException(
            `Cannot delete owner. Reassign or delete their ${assignedBinCount} assigned SmartBin(s) first.`,
          );
        }

        // Remove the owner record safely
        await transactionalEntityManager.remove(owner);

        return {
          message: `Owner account "${owner.name}" deleted successfully`,
        };
      },
    );
  }

  /**
   * Update user details (Super Admin or Sub-Admin within district)
   */
  async updateUser(
    id: string,
    dto: UpdateUserDto,
    currentUserId?: string,
    currentUser?: RequestUserWithDistrict,
  ): Promise<User> {
    return this.userRepository.manager.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
      });
      if (!user) {
        throw new NotFoundException(`User with ID "${id}" not found`);
      }

      if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
        if (
          user.role === UserRole.SUPER_ADMIN ||
          user.role === UserRole.SUB_ADMIN
        ) {
          throw new ForbiddenException(
            'Forbidden: Sub-Administrators cannot modify administrator accounts',
          );
        }
        const inDistrict = await this.isUserInSubAdminDistrict(
          id,
          currentUser.district,
        );
        if (!inDistrict) {
          throw new ForbiddenException(
            `Forbidden: You do not have permission to update users outside your designated district (${currentUser.district})`,
          );
        }
        if (dto.district !== undefined) {
          if (
            dto.district === null ||
            !isMatchingDistrict(currentUser.district, dto.district)
          ) {
            throw new ForbiddenException(
              `Forbidden: You cannot change a user's district outside your designated district (${currentUser.district})`,
            );
          }
        }
        if (dto.location !== undefined) {
          if (
            dto.location === null ||
            !isMatchingDistrict(currentUser.district, dto.location)
          ) {
            throw new ForbiddenException(
              `Forbidden: You cannot change a user's location outside your designated district (${currentUser.district})`,
            );
          }
        }
      }

      if (
        dto.email &&
        dto.email.trim().toLowerCase() !== user.email.toLowerCase()
      ) {
        const existing = await manager.findOne(User, {
          where: { email: dto.email.trim().toLowerCase() },
        });
        if (existing && existing.id !== id) {
          throw new ConflictException(
            'Email is already in use by another account',
          );
        }
        user.email = dto.email.trim().toLowerCase();
      }

      if (dto.name !== undefined) user.name = dto.name.trim();
      if (dto.phone !== undefined)
        user.phone = dto.phone ? dto.phone.trim() : null;
      if (dto.avatar_url !== undefined) user.avatar_url = dto.avatar_url;
      if (dto.location !== undefined)
        user.location = dto.location ? dto.location.trim() : null;
      if (dto.district !== undefined)
        user.district = dto.district ? dto.district.trim() : null;

      if (dto.isActive !== undefined) {
        if (dto.isActive === false && user.isActive) {
          if (currentUserId && user.id === currentUserId) {
            throw new BadRequestException(
              'You cannot deactivate your own user account',
            );
          }

          if (user.role === UserRole.SUPER_ADMIN) {
            // Pessimistic write lock serialized by user.id to prevent concurrent
            // requests from deactivating all active Super Admins simultaneously
            const superAdmins = await manager
              .createQueryBuilder(User, 'user')
              .setLock('pessimistic_write')
              .where('user.role = :role', { role: UserRole.SUPER_ADMIN })
              .orderBy('user.id', 'ASC')
              .getMany();

            const activeSuperAdmins = superAdmins.filter(
              (admin) => admin.isActive,
            );
            const isTargetActive = activeSuperAdmins.some(
              (admin) => admin.id === user.id,
            );

            if (isTargetActive && activeSuperAdmins.length <= 1) {
              throw new BadRequestException(
                'Cannot deactivate the last remaining active Super Admin',
              );
            }
          }
        }
        user.isActive = dto.isActive;
      }

      await manager.save(user);

      return manager.findOne(User, {
        where: { id },
        select: SAFE_FIELDS,
      }) as Promise<User>;
    });
  }

  /**
   * Delete user account (Super Admin or Sub-Admin within district)
   */
  async deleteUser(
    id: string,
    currentUserId?: string,
    currentUser?: RequestUserWithDistrict,
  ): Promise<{ message: string }> {
    return this.userRepository.manager.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
      });
      if (!user) {
        throw new NotFoundException(`User with ID "${id}" not found`);
      }

      if (currentUser?.role === CommonUserRole.SUB_ADMIN) {
        if (
          user.role === UserRole.SUPER_ADMIN ||
          user.role === UserRole.SUB_ADMIN
        ) {
          throw new ForbiddenException(
            'Forbidden: Sub-Administrators cannot delete administrator accounts',
          );
        }
        const inDistrict = await this.isUserInSubAdminDistrict(
          id,
          currentUser.district,
        );
        if (!inDistrict) {
          throw new ForbiddenException(
            `Forbidden: You do not have permission to delete users outside your designated district (${currentUser.district})`,
          );
        }
      }

      if (currentUserId && user.id === currentUserId) {
        throw new BadRequestException(
          'You cannot delete your own user account',
        );
      }

      if (user.role === UserRole.SUPER_ADMIN) {
        // Pessimistic write lock serialized by user.id to prevent concurrent
        // requests from deleting all Super Admins simultaneously
        const superAdmins = await manager
          .createQueryBuilder(User, 'user')
          .setLock('pessimistic_write')
          .where('user.role = :role', { role: UserRole.SUPER_ADMIN })
          .orderBy('user.id', 'ASC')
          .getMany();

        if (superAdmins.length <= 1) {
          throw new BadRequestException(
            'Cannot delete the last remaining Super Admin',
          );
        }

        const activeSuperAdmins = superAdmins.filter((admin) => admin.isActive);
        const isTargetActive = activeSuperAdmins.some(
          (admin) => admin.id === user.id,
        );

        if (isTargetActive && activeSuperAdmins.length <= 1) {
          throw new BadRequestException(
            'Cannot delete the last remaining active Super Admin',
          );
        }
      }

      if (user.role === UserRole.OWNER) {
        const assignedBinCount = await manager.count(SmartBin, {
          where: { ownerId: id },
          withDeleted: true,
        });
        if (assignedBinCount > 0) {
          throw new BadRequestException(
            `Cannot delete owner. Reassign or delete their ${assignedBinCount} assigned SmartBin(s) first.`,
          );
        }
      }

      await manager.remove(user);

      return {
        message: `User account "${user.name}" deleted successfully`,
      };
    });
  }
}
