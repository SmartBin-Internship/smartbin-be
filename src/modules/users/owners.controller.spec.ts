import { Test, TestingModule } from '@nestjs/testing';
import { OwnersController } from './owners.controller';
import { UserService } from './users.service';
import { UserRole } from './entities/user.entity';

describe('OwnersController', () => {
  let controller: OwnersController;
  let userService: {
    createOwner: jest.Mock;
    findAllOwners: jest.Mock;
    findOwnerById: jest.Mock;
    updateOwner: jest.Mock;
    toggleOwnerStatus: jest.Mock;
    resetOwnerPassword: jest.Mock;
    assignBinsToOwner: jest.Mock;
    deleteOwner: jest.Mock;
  };

  beforeEach(async () => {
    userService = {
      createOwner: jest.fn(),
      findAllOwners: jest.fn(),
      findOwnerById: jest.fn(),
      updateOwner: jest.fn(),
      toggleOwnerStatus: jest.fn(),
      resetOwnerPassword: jest.fn(),
      assignBinsToOwner: jest.fn(),
      deleteOwner: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [OwnersController],
      providers: [{ provide: UserService, useValue: userService }],
    }).compile();

    controller = module.get<OwnersController>(OwnersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('createOwner() should delegate to userService with currentUser', async () => {
    const dto = { name: 'O', email: 'o@test.com', password: '123' };
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    userService.createOwner.mockResolvedValue({ id: '1', ...dto } as any);
    const res = await controller.createOwner(dto, mockUser);
    expect(userService.createOwner).toHaveBeenCalledWith(dto, mockUser);
    expect(res).toHaveProperty('id', '1');
  });

  it('findAllOwners() should delegate with boolean parsed isActive and currentUser', async () => {
    userService.findAllOwners.mockResolvedValue([] as any);
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    await controller.findAllOwners('search', 'true', mockUser);
    expect(userService.findAllOwners).toHaveBeenCalledWith(
      'search',
      true,
      mockUser,
    );

    await controller.findAllOwners(undefined, undefined, undefined);
    expect(userService.findAllOwners).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
    );
  });

  it('findOwnerById() should delegate to userService with currentUser', async () => {
    userService.findOwnerById.mockResolvedValue({ id: '1' } as any);
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    const res = await controller.findOwnerById('1', mockUser);
    expect(userService.findOwnerById).toHaveBeenCalledWith('1', mockUser);
    expect(res).toEqual({ id: '1' });
  });

  it('updateOwner() should delegate to userService with currentUser', async () => {
    const dto = { name: 'New' };
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    userService.updateOwner.mockResolvedValue({ id: '1' } as any);
    const res = await controller.updateOwner('1', dto, mockUser);
    expect(userService.updateOwner).toHaveBeenCalledWith('1', dto, mockUser);
    expect(res).toEqual({ id: '1' });
  });

  it('toggleOwnerStatus() should delegate to userService with currentUser', async () => {
    const dto = { isActive: false };
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    userService.toggleOwnerStatus.mockResolvedValue({
      id: '1',
      isActive: false,
    } as any);
    const res = await controller.toggleOwnerStatus('1', dto, mockUser);
    expect(userService.toggleOwnerStatus).toHaveBeenCalledWith(
      '1',
      dto,
      mockUser,
    );
    expect(res).toEqual({ id: '1', isActive: false });
  });

  it('resetOwnerPassword() should delegate to userService', async () => {
    const dto = { newPassword: 'p' };
    userService.resetOwnerPassword.mockResolvedValue({ message: 'ok' });
    const res = await controller.resetOwnerPassword('1', dto);
    expect(userService.resetOwnerPassword).toHaveBeenCalledWith('1', dto);
    expect(res).toEqual({ message: 'ok' });
  });

  it('assignBinsToOwner() should delegate to userService with user context', async () => {
    const dto = { binIds: ['b1'] };
    const user = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    userService.assignBinsToOwner.mockResolvedValue({
      message: 'ok',
      assignedCount: 1,
      bins: [],
    });
    const res = await controller.assignBinsToOwner('1', dto, user);
    expect(userService.assignBinsToOwner).toHaveBeenCalledWith('1', dto, user);
    expect(res.assignedCount).toBe(1);
  });

  it('deleteOwner() should delegate to userService with currentUser', async () => {
    const mockUser = {
      userId: 'sub1',
      email: 'sub@test.com',
      role: UserRole.SUB_ADMIN,
      district: 'Daun Penh',
    };
    userService.deleteOwner.mockResolvedValue({ message: 'deleted' });
    const res = await controller.deleteOwner('1', mockUser);
    expect(userService.deleteOwner).toHaveBeenCalledWith('1', mockUser);
    expect(res).toEqual({ message: 'deleted' });
  });
});
