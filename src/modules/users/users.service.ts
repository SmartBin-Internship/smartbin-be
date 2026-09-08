import {
  ConflictException,
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsSelect, In, Repository } from 'typeorm';
import { User, UserRole } from './entities/user.entity';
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

@Injectable()
export class UserService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,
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

    const hashedPassword = await bcrypt.hash(createUserDto.password, 10);

    const user = this.userRepository.create({
      name: createUserDto.name,
      email,
      passwordHash: hashedPassword,
      role: createUserDto.role,
      phone: createUserDto.phone || null,
      avatar_url: createUserDto.avatar_url || null,
      location: createUserDto.location || null,
      district: createUserDto.district || createUserDto.location || null,
    });

    const savedUser = await this.userRepository.save(user);

    return this.userRepository.findOne({
      where: { id: savedUser.id },
      select: SAFE_FIELDS,
    }) as Promise<User>;
  }

  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      select: SAFE_FIELDS,
    });
  }

  async findOne(id: string): Promise<User> {
    const user = await this.userRepository.findOne({
      where: { id },
      select: SAFE_FIELDS,
    });
    if (!user) {
      throw new NotFoundException(`User ID "${id}" not found`);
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
      },
    });
  }

  async getProfile(userId: string): Promise<User> {
    return this.findOne(userId);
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

    user.passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepository.save(user);

    return { message: 'Password changed successfully' };
  }

  // ==========================================
  // ADMIN — OWNER MANAGEMENT METHODS
  // ==========================================

  /**
   * Register a new Owner account (Super Admin only)
   */
  async createOwner(dto: CreateOwnerDto): Promise<User> {
    const email = dto.email.trim().toLowerCase();

    const existingUser = await this.userRepository.findOne({
      where: { email },
    });
    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const hashedPassword = await bcrypt.hash(dto.password, 10);

    const owner = this.userRepository.create({
      name: dto.name.trim(),
      email,
      passwordHash: hashedPassword,
      role: UserRole.OWNER,
      phone: dto.phone || null,
      avatar_url: dto.avatar_url || null,
      location: dto.location || null,
      isActive: true,
    });

    const savedOwner = await this.userRepository.save(owner);
    return this.findOne(savedOwner.id);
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
   * Update Owner details (Super Admin only)
   */
  async updateOwner(id: string, dto: UpdateOwnerDto): Promise<User> {
    const owner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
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
    if (dto.location !== undefined) owner.location = dto.location || null;
    if (dto.isActive !== undefined) owner.isActive = dto.isActive;

    await this.userRepository.save(owner);
    return this.findOne(id);
  }

  /**
   * Activate or deactivate an Owner account (Super Admin only)
   */
  async toggleOwnerStatus(
    id: string,
    dto: ToggleOwnerStatusDto,
  ): Promise<User> {
    const owner = await this.userRepository.findOne({
      where: { id, role: UserRole.OWNER },
    });

    if (!owner) {
      throw new NotFoundException(`Owner with ID "${id}" not found`);
    }

    owner.isActive = dto.isActive;
    await this.userRepository.save(owner);
    return this.findOne(id);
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

    owner.passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userRepository.save(owner);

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

    if (dto.binIds.length > 0) {
      const bins = await this.binRepository.findBy({ id: In(dto.binIds) });
      if (bins.length !== dto.binIds.length) {
        throw new BadRequestException(
          'One or more SmartBin IDs were not found in the database',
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
      await this.binRepository.save(bins);
    }

    const updatedOwner = await this.findOwnerById(ownerId, currentUser);
    return {
      message: `Successfully assigned ${dto.binIds.length} SmartBin(s) to ${owner.name}`,
      assignedCount: dto.binIds.length,
      bins: updatedOwner.smartBins,
    };
  }

  /**
   * Delete Owner account (Super Admin only)
   * Unassigns all SmartBins linked to this owner before deletion.
   */
  async deleteOwner(id: string): Promise<{ message: string }> {
    return this.userRepository.manager.transaction(
      async (transactionalEntityManager) => {
        const owner = await this.userRepository.findOne({
          where: { id, role: UserRole.OWNER },
        });

        if (!owner) {
          throw new NotFoundException(`Owner with ID "${id}" not found`);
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
   * Update user details (Super Admin only)
   */
  async updateUser(
    id: string,
    dto: UpdateUserDto,
    currentUserId?: string,
  ): Promise<User> {
    return this.userRepository.manager.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
      });
      if (!user) {
        throw new NotFoundException(`User with ID "${id}" not found`);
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
   * Delete user account (Super Admin only)
   */
  async deleteUser(
    id: string,
    currentUserId?: string,
  ): Promise<{ message: string }> {
    return this.userRepository.manager.transaction(async (manager) => {
      const user = await manager.findOne(User, {
        where: { id },
      });
      if (!user) {
        throw new NotFoundException(`User with ID "${id}" not found`);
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
