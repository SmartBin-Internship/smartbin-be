import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { BadRequestException } from '@nestjs/common';
import {
  SystemSettingsService,
  DEFAULT_SYSTEM_SETTINGS,
  escapeLikeWildcards,
} from './system-settings.service';
import { SystemSetting } from './entities/system-setting.entity';
import { LoginAttempt } from './entities/login-attempt.entity';
import { SettingCategory } from './enums/setting-category.enum';

describe('SystemSettingsService', () => {
  let service: SystemSettingsService;
  let repo: jest.Mocked<Repository<SystemSetting>>;
  let loginAttemptRepo: jest.Mocked<Repository<LoginAttempt>>;
  let mockDataSource: { query: jest.Mock; transaction: jest.Mock };

  beforeEach(async () => {
    const mockRepo = {
      find: jest.fn(),
      findOne: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
    };

    const mockLoginAttemptRepo = {
      findOne: jest.fn(),
      delete: jest.fn(),
      query: jest.fn(),
    };

    mockDataSource = {
      query: jest.fn(),
      transaction: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SystemSettingsService,
        {
          provide: getRepositoryToken(SystemSetting),
          useValue: mockRepo,
        },
        {
          provide: getRepositoryToken(LoginAttempt),
          useValue: mockLoginAttemptRepo,
        },
        {
          provide: DataSource,
          useValue: mockDataSource,
        },
      ],
    }).compile();

    service = module.get<SystemSettingsService>(SystemSettingsService);
    repo = module.get(getRepositoryToken(SystemSetting));
    loginAttemptRepo = module.get(getRepositoryToken(LoginAttempt));
  });

  describe('getAllSettings', () => {
    it('should return all categories with default values when DB is empty', async () => {
      repo.find.mockResolvedValue([]);

      const result = await service.getAllSettings();

      expect(result).toEqual(DEFAULT_SYSTEM_SETTINGS);
      expect(result[SettingCategory.AUTHENTICATION].passwordMinLength).toBe(8);
      expect(
        result[SettingCategory.NOTIFICATIONS].systemEmailNotifications,
      ).toBe(true);
      expect(result[SettingCategory.API].enablePublicApi).toBe(true);
      expect(result[SettingCategory.MAINTENANCE].isMaintenanceMode).toBe(false);
    });

    it('should merge stored values over defaults', async () => {
      const storedSetting: Partial<SystemSetting> = {
        category: SettingCategory.AUTHENTICATION,
        values: { passwordMinLength: 14, requireSpecialCharacters: true },
      };
      repo.find.mockResolvedValue([storedSetting as SystemSetting]);

      const result = await service.getAllSettings();

      expect(result[SettingCategory.AUTHENTICATION].passwordMinLength).toBe(14);
      expect(
        result[SettingCategory.AUTHENTICATION].requireSpecialCharacters,
      ).toBe(true);
      expect(result[SettingCategory.AUTHENTICATION].requireUppercase).toBe(
        true,
      ); // default preserved
      expect(result[SettingCategory.AUTHENTICATION].requireLowercase).toBe(
        true,
      ); // default preserved
      expect(result[SettingCategory.MAINTENANCE].isMaintenanceMode).toBe(false);
    });
  });

  describe('getCategory', () => {
    it('should throw BadRequestException if category is invalid', async () => {
      await expect(service.getCategory('invalid_category')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should return default values if category record is not yet in DB', async () => {
      repo.findOne.mockResolvedValue(null);

      const result = await service.getCategory(SettingCategory.MAINTENANCE);

      expect(result.category).toBe(SettingCategory.MAINTENANCE);
      expect(result.values.isMaintenanceMode).toBe(false);
      expect(result.updatedBy).toBeNull();
    });

    it('should return stored category with updatedBy details', async () => {
      const storedSetting: Partial<SystemSetting> = {
        category: SettingCategory.API,
        values: { enablePublicApi: false },
        updatedAt: new Date(),
        updatedBy: {
          id: 'admin-uuid',
          name: 'Super Admin',
          email: 'admin@smartbin.io',
        } as any,
      };
      repo.findOne.mockResolvedValue(storedSetting as SystemSetting);

      const result = await service.getCategory(SettingCategory.API);

      expect(result.values.enablePublicApi).toBe(false);
      expect(result.values.apiVersionHeaderRequired).toBe(false);
      expect(result.updatedBy?.name).toBe('Super Admin');
    });
  });

  describe('updateCategory (Partial update & validation)', () => {
    it('should throw BadRequestException for unknown category', async () => {
      await expect(
        service.updateCategory('unknown', { foo: 'bar' }, 'user-id'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw BadRequestException if payload fails validation rules', async () => {
      // passwordMinLength min is 6, maxLoginAttempts max is 10
      await expect(
        service.updateCategory(
          SettingCategory.AUTHENTICATION,
          { passwordMinLength: 3 },
          'user-id',
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateCategory(
          SettingCategory.AUTHENTICATION,
          { maxLoginAttempts: 25 },
          'user-id',
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.updateCategory(
          SettingCategory.NOTIFICATIONS,
          { alertDigestFrequency: 'hourly' }, // invalid enum
          'user-id',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject non-whitelisted unexpected properties', async () => {
      await expect(
        service.updateCategory(
          SettingCategory.API,
          { unknownProperty: 'malicious' },
          'user-id',
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('should perform partial update using atomic JSONB merge and preserve untouched category keys', async () => {
      // Mock the atomic upsert query to return the setting ID
      mockDataSource.query.mockResolvedValueOnce([{ id: 'setting-uuid' }]);

      // Mock the findOne reload after upsert
      repo.findOne.mockResolvedValueOnce({
        id: 'setting-uuid',
        category: SettingCategory.AUTHENTICATION,
        values: {
          passwordMinLength: 12,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSpecialCharacters: false,
          maxLoginAttempts: 5,
          lockoutDurationMinutes: 15,
          sessionTimeoutMinutes: 120,
        },
        updatedById: 'user-admin',
        updatedAt: new Date(),
        updatedBy: {
          id: 'user-admin',
          name: 'Super Admin',
          email: 'admin@smartbin.io',
        },
      } as any);

      const result = await service.updateCategory(
        SettingCategory.AUTHENTICATION,
        { passwordMinLength: 12 },
        'user-admin',
      );

      // Verify atomic upsert was called instead of repo.save
      expect(mockDataSource.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT (category)'),
        expect.arrayContaining([
          SettingCategory.AUTHENTICATION,
          expect.any(String), // insertValues JSON
          'user-admin',
          expect.any(String), // validatedValues JSON (only the partial update)
        ]),
      );

      // Verify the partial JSON sent for the merge contains only the changed field
      const queryArgs = mockDataSource.query.mock.calls[0][1];
      const mergeJson = JSON.parse(queryArgs[3]);
      expect(mergeJson).toEqual({ passwordMinLength: 12 });

      // Verify repo.save was NOT called (replaced by atomic upsert)
      expect(repo.save).not.toHaveBeenCalled();

      expect(result.values.passwordMinLength).toBe(12);
      expect(result.values.requireUppercase).toBe(true); // untouched (from reload)
      expect(result.values.maxLoginAttempts).toBe(5); // untouched (from reload)
      expect(result.updatedBy?.email).toBe('admin@smartbin.io');
    });

    it('should use JSONB || operator for atomic merge to prevent concurrent lost updates', async () => {
      mockDataSource.query.mockResolvedValueOnce([{ id: 'setting-uuid' }]);
      repo.findOne.mockResolvedValueOnce({
        id: 'setting-uuid',
        category: SettingCategory.AUTHENTICATION,
        values: {
          ...DEFAULT_SYSTEM_SETTINGS[SettingCategory.AUTHENTICATION],
          sessionTimeoutMinutes: 60,
        },
        updatedAt: new Date(),
      } as any);

      await service.updateCategory(
        SettingCategory.AUTHENTICATION,
        { sessionTimeoutMinutes: 60 },
        'user-admin',
      );

      // Verify the SQL uses the || JSONB merge operator
      const sql = mockDataSource.query.mock.calls[0][0];
      expect(sql).toContain('system_settings.values || $4::jsonb');
    });
  });

  describe('getPublicMaintenance', () => {
    it('should return safe public maintenance defaults when DB is empty', async () => {
      repo.findOne.mockResolvedValue(null);

      const result = await service.getPublicMaintenance();

      expect(result).toEqual({
        isMaintenanceMode: false,
        maintenanceMessage:
          'The SmartBin platform is currently undergoing scheduled maintenance. Please check back shortly.',
        estimatedEndTime: null,
      });
    });

    it('should return configured maintenance state', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.MAINTENANCE,
        values: {
          isMaintenanceMode: true,
          maintenanceMessage: 'System upgrading until 5 PM.',
          estimatedEndTime: '2026-09-12T17:00:00.000Z',
        },
      } as unknown as SystemSetting);

      const result = await service.getPublicMaintenance();

      expect(result.isMaintenanceMode).toBe(true);
      expect(result.maintenanceMessage).toBe('System upgrading until 5 PM.');
      expect(result.estimatedEndTime).toBe('2026-09-12T17:00:00.000Z');
    });
  });

  describe('Runtime Consumer: validatePassword', () => {
    it('should pass password meeting default policy', async () => {
      repo.findOne.mockResolvedValue(null); // uses defaults (min: 8, uppercase, number)

      await expect(
        service.validatePassword('Password123'),
      ).resolves.not.toThrow();
    });

    it('should throw BadRequestException if password is too short', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.validatePassword('Pass1')).rejects.toThrow(
        /at least 8 characters long/,
      );
    });

    it('should throw BadRequestException if missing uppercase', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.validatePassword('password123')).rejects.toThrow(
        /contain at least one uppercase letter/,
      );
    });

    it('should throw BadRequestException if missing lowercase', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.validatePassword('AAAAAAAA1')).rejects.toThrow(
        /contain at least one lowercase letter/,
      );
    });

    it('should throw BadRequestException if missing number', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.validatePassword('PasswordOnly')).rejects.toThrow(
        /contain at least one numeric digit/,
      );
    });

    it('should throw BadRequestException if special character is required but missing', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          ...DEFAULT_SYSTEM_SETTINGS[SettingCategory.AUTHENTICATION],
          requireSpecialCharacters: true,
        },
      } as unknown as SystemSetting);

      await expect(service.validatePassword('Password123')).rejects.toThrow(
        /contain at least one special character/,
      );

      await expect(
        service.validatePassword('Password123!'),
      ).resolves.not.toThrow();
    });

    it('should support relaxed policy (min 6, no uppercase, no lowercase, no numbers required)', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          ...DEFAULT_SYSTEM_SETTINGS[SettingCategory.AUTHENTICATION],
          passwordMinLength: 6,
          requireUppercase: false,
          requireLowercase: false,
          requireNumbers: false,
          requireSpecialCharacters: false,
        },
      } as unknown as SystemSetting);

      // 'ABCDEF' has only uppercase, no lowercase, no digits, 6 chars -> valid under relaxed policy
      await expect(service.validatePassword('ABCDEF')).resolves.not.toThrow();

      // 'abcdef' has only lowercase, no digits, 6 chars -> valid under relaxed policy
      await expect(service.validatePassword('abcdef')).resolves.not.toThrow();

      // 5 chars -> should fail min length requirement of 6
      await expect(service.validatePassword('abcde')).rejects.toThrow(
        /at least 6 characters long/,
      );
    });

    it('should enforce strengthened policy (min 10, uppercase, lowercase, numbers, special characters)', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          ...DEFAULT_SYSTEM_SETTINGS[SettingCategory.AUTHENTICATION],
          passwordMinLength: 10,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSpecialCharacters: true,
        },
      } as unknown as SystemSetting);

      // Too short
      await expect(service.validatePassword('Short1!')).rejects.toThrow(
        /at least 10 characters long/,
      );

      // Missing uppercase
      await expect(service.validatePassword('lowercase10!')).rejects.toThrow(
        /contain at least one uppercase letter/,
      );

      // Missing lowercase
      await expect(service.validatePassword('UPPERCASE10!')).rejects.toThrow(
        /contain at least one lowercase letter/,
      );

      // Missing number
      await expect(service.validatePassword('NoNumbersHere!')).rejects.toThrow(
        /contain at least one numeric digit/,
      );

      // Missing special character
      await expect(service.validatePassword('NoSpecialChar10')).rejects.toThrow(
        /contain at least one special character/,
      );

      // Meets all requirements
      await expect(
        service.validatePassword('StrongPass10!'),
      ).resolves.not.toThrow();
    });
  });

  describe('Runtime Consumer helpers', () => {
    it('should return correct maintenance active status', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      expect(await service.isMaintenanceModeActive()).toBe(false);

      repo.findOne.mockResolvedValueOnce({
        category: SettingCategory.MAINTENANCE,
        values: { isMaintenanceMode: true },
      } as unknown as SystemSetting);
      expect(await service.isMaintenanceModeActive()).toBe(true);
    });

    it('should return correct public API enabled status', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      expect(await service.isPublicApiEnabled()).toBe(true);

      repo.findOne.mockResolvedValueOnce({
        category: SettingCategory.API,
        values: { enablePublicApi: false },
      } as unknown as SystemSetting);
      expect(await service.isPublicApiEnabled()).toBe(false);
    });

    it('should return correct apiVersionHeaderRequired status', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      expect(await service.isApiVersionHeaderRequired()).toBe(false);

      repo.findOne.mockResolvedValueOnce({
        category: SettingCategory.API,
        values: { apiVersionHeaderRequired: true },
      } as unknown as SystemSetting);
      expect(await service.isApiVersionHeaderRequired()).toBe(true);
    });

    it('should return authentication settings', async () => {
      repo.findOne.mockResolvedValueOnce(null);
      const settings = await service.getAuthenticationSettings();
      expect(settings.requireUppercase).toBe(true);
      expect(settings.requireLowercase).toBe(true);
      expect(settings.maxLoginAttempts).toBe(20);
      expect(settings.lockoutDurationMinutes).toBe(15);
      expect(settings.sessionTimeoutMinutes).toBe(120);
    });

    it('should record failed logins and trigger lockout via atomic UPSERT', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          maxLoginAttempts: 3,
          lockoutDurationMinutes: 10,
        },
      } as unknown as SystemSetting);

      const email = 'victim@example.com';
      loginAttemptRepo.findOne.mockResolvedValueOnce(null);
      expect((await service.isAccountLocked(email)).isLocked).toBe(false);

      // 1st failed attempt
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 1,
                  locked_until: null,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          return cb(mockManager);
        },
      );
      const res1 = await service.recordFailedLogin(email);
      expect(res1.isLocked).toBe(false);
      expect(res1.attempts).toBe(1);

      // Verify transaction was called (advisory lock serialization)
      expect(mockDataSource.transaction).toHaveBeenCalled();

      // 2nd failed attempt
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 2,
                  locked_until: null,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          return cb(mockManager);
        },
      );
      const res2 = await service.recordFailedLogin(email);
      expect(res2.isLocked).toBe(false);
      expect(res2.attempts).toBe(2);

      // 3rd failed attempt -> locked
      const lockedUntil = new Date(Date.now() + 10 * 60 * 1000);
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 3,
                  locked_until: lockedUntil,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          return cb(mockManager);
        },
      );
      const res3 = await service.recordFailedLogin(email);
      expect(res3.isLocked).toBe(true);
      expect(res3.attempts).toBe(3);
      expect(res3.remainingMinutes).toBe(10);

      // Verify isAccountLocked returns true while lock is active
      loginAttemptRepo.findOne.mockResolvedValueOnce({
        id: 'attempt-1',
        identifier: email,
        attempts: 3,
        lockedUntil,
        lastAttemptAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const lockCheck = await service.isAccountLocked(email);
      expect(lockCheck.isLocked).toBe(true);
      expect(lockCheck.remainingMinutes).toBe(10);

      // Lock expired -> cleaned up and returns false
      const expiredLock = new Date(Date.now() - 5 * 60 * 1000);
      loginAttemptRepo.findOne.mockResolvedValueOnce({
        id: 'attempt-1',
        identifier: email,
        attempts: 3,
        lockedUntil: expiredLock,
        lastAttemptAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const expiredCheck = await service.isAccountLocked(email);
      expect(expiredCheck.isLocked).toBe(false);
      expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
        identifier: email,
      });

      // Reset failed logins
      await service.resetFailedLogins(email);
      expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
        identifier: email,
      });
    });

    it('should isolate lockout per source (clientIp) and return progressive delays', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          maxLoginAttempts: 3,
          lockoutDurationMinutes: 10,
        },
      } as unknown as SystemSetting);

      const email = 'target@example.com';
      const attackerIp = '198.51.100.20';
      const userIp = '203.0.113.1';

      // 1st failed attempt from attacker: 0ms delay
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 1,
                  locked_until: null,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          return cb(mockManager);
        },
      );
      const res1 = await service.recordFailedLogin(email, attackerIp);
      expect(res1.isLocked).toBe(false);
      expect(res1.delayMs).toBe(0);
      // Verify transaction was called (advisory lock serialization)
      expect(mockDataSource.transaction).toHaveBeenCalled();

      // 2nd failed attempt from attacker: 300ms progressive delay
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 2,
                  locked_until: null,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          return cb(mockManager);
        },
      );
      const res2 = await service.recordFailedLogin(email, attackerIp);
      expect(res2.isLocked).toBe(false);
      expect(res2.delayMs).toBe(300);

      // Check lock for legitimate user from another IP -> not locked!
      loginAttemptRepo.findOne.mockResolvedValueOnce(null); // sourceKey not found
      loginAttemptRepo.findOne.mockResolvedValueOnce(null); // baseKey not found
      const userLock = await service.isAccountLocked(email, userIp);
      expect(userLock.isLocked).toBe(false);
    });

    it('should handle valid 255-character email combined with IPv6 address exceeding 255-char key limit', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          maxLoginAttempts: 3,
          lockoutDurationMinutes: 10,
        },
      } as unknown as SystemSetting);

      // Valid 255-character email (64 + 1 + 61 + 1 + 61 + 1 + 61 + 1 + 4 = 255)
      const maxEmail =
        'a'.repeat(64) +
        '@' +
        'b'.repeat(61) +
        '.' +
        'c'.repeat(61) +
        '.' +
        'd'.repeat(61) +
        '.info';
      const ipv6 = '2001:0db8:85a3:0000:0000:8a2e:0370:7334';
      const expectedCompositeKey = `${maxEmail}:${ipv6}`;

      expect(maxEmail.length).toBe(255);
      expect(ipv6.length).toBe(39);
      expect(expectedCompositeKey.length).toBe(295);

      // 1. recordFailedLogin: executes UPSERT with the 295-char composite key without truncation or error
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([
                {
                  attempts: 1,
                  locked_until: null,
                  last_attempt_at: new Date(),
                },
              ]),
          };
          const result = await cb(mockManager);
          // Verify advisory lock was acquired and query used correct params
          expect(mockManager.query).toHaveBeenNthCalledWith(
            1,
            expect.stringContaining('pg_advisory_xact_lock'),
            [741953821],
          );
          expect(mockManager.query).toHaveBeenNthCalledWith(
            2,
            expect.stringContaining('WITH row_count AS'),
            [expectedCompositeKey, 3, 10, 10_000],
          );
          return result;
        },
      );
      const result = await service.recordFailedLogin(maxEmail, ipv6);
      expect(result.isLocked).toBe(false);
      expect(mockDataSource.transaction).toHaveBeenCalled();

      // 2. isAccountLocked: queries composite key directly
      loginAttemptRepo.findOne.mockResolvedValueOnce({
        id: 'attempt-ipv6',
        identifier: expectedCompositeKey,
        attempts: 3,
        lockedUntil: new Date(Date.now() + 10 * 60 * 1000),
        lastAttemptAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const lockCheck = await service.isAccountLocked(maxEmail, ipv6);
      expect(lockCheck.isLocked).toBe(true);
      expect(loginAttemptRepo.findOne).toHaveBeenCalledWith({
        where: { identifier: expectedCompositeKey },
      });

      // 3. resetFailedLogins: cleans up base email and all wildcard per-source entries
      await service.resetFailedLogins(maxEmail);
      expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
        identifier: maxEmail,
      });
      expect(loginAttemptRepo.query).toHaveBeenCalledWith(
        `DELETE FROM login_attempts WHERE identifier = $1 OR identifier LIKE $2 ESCAPE '\\'`,
        [maxEmail, `${maxEmail}:%`],
      );
    });

    it('should apply conservative lockout when login_attempts table is fully saturated with active locks', async () => {
      repo.findOne.mockResolvedValue({
        category: SettingCategory.AUTHENTICATION,
        values: {
          maxLoginAttempts: 3,
          lockoutDurationMinutes: 10,
        },
      } as unknown as SystemSetting);

      // Simulate: eviction CTE found no evictable rows (all actively locked),
      // and the identifier is new, so the INSERT returned no rows
      mockDataSource.transaction.mockImplementationOnce(
        async (cb: (manager: { query: jest.Mock }) => Promise<unknown>) => {
          const mockManager = {
            query: jest
              .fn()
              .mockResolvedValueOnce(undefined) // pg_advisory_xact_lock
              .mockResolvedValueOnce([]), // CTE returns empty — table saturated
          };
          return cb(mockManager);
        },
      );

      const result = await service.recordFailedLogin(
        'new-attacker@example.com',
      );

      // Should return conservative lockout — NOT untracked pass-through
      expect(result.isLocked).toBe(true);
      expect(result.attempts).toBe(3); // maxLoginAttempts
      expect(result.lockedUntil).toBeInstanceOf(Date);
      expect(result.remainingMinutes).toBe(10); // lockoutDurationMinutes

      // Verify the transaction was called (advisory lock serialization)
      expect(mockDataSource.transaction).toHaveBeenCalled();
    });

    it('should delete expired lockouts and stale attempts in cleanupExpiredLoginAttempts', async () => {
      loginAttemptRepo.query
        .mockResolvedValueOnce([{ id: 'uuid-1' }, { id: 'uuid-2' }]) // DELETE expired
        .mockResolvedValueOnce([]); // bounded count cleanup

      const deleted = await service.cleanupExpiredLoginAttempts(15);
      expect(deleted).toBe(2);
      expect(loginAttemptRepo.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM login_attempts'),
        [15],
      );
    });

    it('should enforce bounded DB cap covering both locked and unlocked attempts', async () => {
      loginAttemptRepo.query
        .mockResolvedValueOnce([]) // DELETE expired
        .mockResolvedValueOnce([]); // bounded count cleanup

      await service.cleanupExpiredLoginAttempts();

      expect(loginAttemptRepo.query).toHaveBeenNthCalledWith(
        2,
        expect.stringMatching(/ORDER BY\s+CASE WHEN locked_until IS NOT NULL/i),
        [10000],
      );
    });

    it('should initialize and destroy cleanup interval cleanly on lifecycle hooks', () => {
      const clearIntervalSpy = jest.spyOn(global, 'clearInterval');
      service.onModuleInit();
      expect((service as any).cleanupInterval).toBeDefined();

      service.onModuleDestroy();
      expect(clearIntervalSpy).toHaveBeenCalled();
      expect((service as any).cleanupInterval).toBeNull();
    });

    describe('escapeLikeWildcards and SQL wildcard protection in resetFailedLogins', () => {
      it('should escape backslash, percent, and underscore characters in escapeLikeWildcards', () => {
        expect(escapeLikeWildcards('normal@example.com')).toBe(
          'normal@example.com',
        );
        expect(escapeLikeWildcards('%@example.com')).toBe('\\%@example.com');
        expect(escapeLikeWildcards('user%name@example.com')).toBe(
          'user\\%name@example.com',
        );
        expect(escapeLikeWildcards('user_1@example.com')).toBe(
          'user\\_1@example.com',
        );
        expect(escapeLikeWildcards('domain\\user@example.com')).toBe(
          'domain\\\\user@example.com',
        );
        expect(escapeLikeWildcards('test\\%_user@example.com')).toBe(
          'test\\\\\\%\\_user@example.com',
        );
      });

      it('should escape percent in email to prevent clearing other accounts lockouts', async () => {
        const percentEmail = '%@example.com';
        await service.resetFailedLogins(percentEmail);

        expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
          identifier: percentEmail,
        });
        expect(loginAttemptRepo.query).toHaveBeenCalledWith(
          `DELETE FROM login_attempts WHERE identifier = $1 OR identifier LIKE $2 ESCAPE '\\'`,
          [percentEmail, `\\%@example.com:%`],
        );
      });

      it('should escape underscore in email to prevent matching single-character variations of other accounts', async () => {
        const underscoreEmail = 'user_1@example.com';
        await service.resetFailedLogins(underscoreEmail);

        expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
          identifier: underscoreEmail,
        });
        expect(loginAttemptRepo.query).toHaveBeenCalledWith(
          `DELETE FROM login_attempts WHERE identifier = $1 OR identifier LIKE $2 ESCAPE '\\'`,
          [underscoreEmail, `user\\_1@example.com:%`],
        );
      });

      it('should escape backslash in email to prevent escaping the subsequent pattern separator', async () => {
        const backslashEmail = 'domain\\user@example.com';
        await service.resetFailedLogins(backslashEmail);

        expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
          identifier: backslashEmail,
        });
        expect(loginAttemptRepo.query).toHaveBeenCalledWith(
          `DELETE FROM login_attempts WHERE identifier = $1 OR identifier LIKE $2 ESCAPE '\\'`,
          [backslashEmail, `domain\\\\user@example.com:%`],
        );
      });

      it('should escape mixed wildcards (\\, %, _) simultaneously with explicit ESCAPE clause', async () => {
        const mixedEmail = 'user%_\\test@example.com';
        await service.resetFailedLogins(mixedEmail);

        expect(loginAttemptRepo.delete).toHaveBeenCalledWith({
          identifier: mixedEmail,
        });
        expect(loginAttemptRepo.query).toHaveBeenCalledWith(
          `DELETE FROM login_attempts WHERE identifier = $1 OR identifier LIKE $2 ESCAPE '\\'`,
          [mixedEmail, `user\\%\\_\\\\test@example.com:%`],
        );
      });
    });
  });
});
