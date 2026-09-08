import { Test, TestingModule } from '@nestjs/testing';
import { UsersController } from './users.controller';
import { UserService } from './users.service';
import { UserRole } from './entities/user.entity';

describe('UsersController', () => {
  let controller: UsersController;
  let userService: {
    create: jest.Mock;
    getProfile: jest.Mock;
    updateProfile: jest.Mock;
    changePassword: jest.Mock;
    findAll: jest.Mock;
    findOne: jest.Mock;
    updateUser: jest.Mock;
    deleteUser: jest.Mock;
  };

  beforeEach(async () => {
    userService = {
      create: jest.fn(),
      getProfile: jest.fn(),
      updateProfile: jest.fn(),
      changePassword: jest.fn(),
      findAll: jest.fn(),
      findOne: jest.fn(),
      updateUser: jest.fn(),
      deleteUser: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UserService, useValue: userService }],
    }).compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('create() should call service.create', async () => {
    const dto = {
      name: 'A',
      email: 'a@a.com',
      password: '123',
      role: UserRole.OWNER,
    };
    userService.create.mockResolvedValue({ id: '1', ...dto } as any);
    const res = await controller.create(dto);
    expect(userService.create).toHaveBeenCalledWith(dto);
    expect(res).toHaveProperty('id', '1');
  });

  it('getProfile() should call service.getProfile', async () => {
    userService.getProfile.mockResolvedValue({ id: 'u1' } as any);
    const res = await controller.getProfile('u1');
    expect(userService.getProfile).toHaveBeenCalledWith('u1');
    expect(res).toEqual({ id: 'u1' });
  });

  it('updateProfile() should call service.updateProfile', async () => {
    const dto = { name: 'New' };
    userService.updateProfile.mockResolvedValue({
      id: 'u1',
      name: 'New',
    } as any);
    const res = await controller.updateProfile('u1', dto);
    expect(userService.updateProfile).toHaveBeenCalledWith('u1', dto);
    expect(res).toHaveProperty('name', 'New');
  });

  it('changePassword() should call service.changePassword', async () => {
    const dto = { currentPassword: 'a', newPassword: 'b' };
    userService.changePassword.mockResolvedValue({ message: 'ok' });
    const res = await controller.changePassword('u1', dto);
    expect(userService.changePassword).toHaveBeenCalledWith('u1', dto);
    expect(res).toEqual({ message: 'ok' });
  });

  it('findAll() should call service.findAll with currentUser', async () => {
    userService.findAll.mockResolvedValue([{ id: '1' }] as any);
    const mockUser = {
      userId: 'u1',
      email: 'admin@smartbin.com',
      role: UserRole.SUPER_ADMIN,
    };
    const res = await controller.findAll(mockUser);
    expect(userService.findAll).toHaveBeenCalledWith(mockUser);
    expect(res).toEqual([{ id: '1' }]);
  });

  it('findOne() should call service.findOne with currentUser', async () => {
    userService.findOne.mockResolvedValue({ id: 'u1' } as any);
    const mockUser = {
      userId: 'u1',
      email: 'admin@smartbin.com',
      role: UserRole.SUPER_ADMIN,
    };
    const res = await controller.findOne('u1', mockUser);
    expect(userService.findOne).toHaveBeenCalledWith('u1', mockUser);
    expect(res).toEqual({ id: 'u1' });
  });

  it('updateUser() should call service.updateUser with currentUser', async () => {
    const dto = { name: 'Admin Updated', district: 'Sen Sok' };
    const mockUser = {
      userId: 'admin-id',
      email: 'admin@smartbin.com',
      role: UserRole.SUPER_ADMIN,
    };
    userService.updateUser.mockResolvedValue({ id: 'u1', ...dto } as any);
    const res = await controller.updateUser('u1', dto, 'admin-id', mockUser);
    expect(userService.updateUser).toHaveBeenCalledWith(
      'u1',
      dto,
      'admin-id',
      mockUser,
    );
    expect(res).toHaveProperty('district', 'Sen Sok');
  });

  it('deleteUser() should call service.deleteUser with currentUser', async () => {
    userService.deleteUser.mockResolvedValue({ message: 'deleted' });
    const mockUser = {
      userId: 'admin-id',
      email: 'admin@smartbin.com',
      role: UserRole.SUPER_ADMIN,
    };
    const res = await controller.deleteUser('u1', 'admin-id', mockUser);
    expect(userService.deleteUser).toHaveBeenCalledWith(
      'u1',
      'admin-id',
      mockUser,
    );
    expect(res).toEqual({ message: 'deleted' });
  });
});
