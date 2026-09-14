import { Test, TestingModule } from '@nestjs/testing';
import { SystemSettingsController } from './system-settings.controller';
import { SystemSettingsService } from './system-settings.service';
import { SettingCategory } from './enums/setting-category.enum';
import { UserRole } from '../users/entities/user.entity';

describe('SystemSettingsController', () => {
  let controller: SystemSettingsController;
  let service: jest.Mocked<SystemSettingsService>;

  const mockAdminUser = {
    userId: 'admin-uuid-1',
    email: 'admin@smartbin.io',
    role: UserRole.SUPER_ADMIN,
  };

  beforeEach(async () => {
    const mockService = {
      getAllSettings: jest.fn(),
      getCategory: jest.fn(),
      updateCategory: jest.fn(),
      getPublicMaintenance: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [SystemSettingsController],
      providers: [
        {
          provide: SystemSettingsService,
          useValue: mockService,
        },
      ],
    }).compile();

    controller = module.get<SystemSettingsController>(SystemSettingsController);
    service = module.get(SystemSettingsService);
  });

  describe('getPublicMaintenance', () => {
    it('should call service.getPublicMaintenance and return public status', async () => {
      const mockResult = {
        isMaintenanceMode: false,
        maintenanceMessage: 'System operational',
        estimatedEndTime: null,
      };
      service.getPublicMaintenance.mockResolvedValue(mockResult);

      const result = await controller.getPublicMaintenance();

      expect(service.getPublicMaintenance).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });
  });

  describe('getAllSettings', () => {
    it('should call service.getAllSettings', async () => {
      const mockResult = {
        [SettingCategory.AUTHENTICATION]: {},
        [SettingCategory.NOTIFICATIONS]: {},
        [SettingCategory.API]: {},
        [SettingCategory.MAINTENANCE]: {},
      } as any;
      service.getAllSettings.mockResolvedValue(mockResult);

      const result = await controller.getAllSettings();

      expect(service.getAllSettings).toHaveBeenCalled();
      expect(result).toEqual(mockResult);
    });
  });

  describe('getCategory', () => {
    it('should call service.getCategory with requested category', async () => {
      const mockResult = {
        category: SettingCategory.MAINTENANCE,
        values: { isMaintenanceMode: false },
      };
      service.getCategory.mockResolvedValue(mockResult);

      const result = await controller.getCategory(SettingCategory.MAINTENANCE);

      expect(service.getCategory).toHaveBeenCalledWith(
        SettingCategory.MAINTENANCE,
      );
      expect(result).toEqual(mockResult);
    });
  });

  describe('updateCategory', () => {
    it('should call service.updateCategory with category, payload, and user ID', async () => {
      const payload = { isMaintenanceMode: true };
      const mockResult = {
        category: SettingCategory.MAINTENANCE,
        values: payload,
      };
      service.updateCategory.mockResolvedValue(mockResult);

      const result = await controller.updateCategory(
        SettingCategory.MAINTENANCE,
        payload,
        mockAdminUser,
      );

      expect(service.updateCategory).toHaveBeenCalledWith(
        SettingCategory.MAINTENANCE,
        payload,
        mockAdminUser.userId,
      );
      expect(result).toEqual(mockResult);
    });
  });

  describe('Role-based access metadata', () => {
    it('should allow SUPER_ADMIN and SUB_ADMIN for getAllSettings', () => {
      const roles = Reflect.getMetadata('roles', controller.getAllSettings);
      expect(roles).toEqual([UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN]);
    });

    it('should allow SUPER_ADMIN and SUB_ADMIN for getCategory', () => {
      const roles = Reflect.getMetadata('roles', controller.getCategory);
      expect(roles).toEqual([UserRole.SUPER_ADMIN, UserRole.SUB_ADMIN]);
    });

    it('should allow only SUPER_ADMIN for updateCategory', () => {
      const roles = Reflect.getMetadata('roles', controller.updateCategory);
      expect(roles).toEqual([UserRole.SUPER_ADMIN]);
    });
  });
});
