import { Test, TestingModule } from '@nestjs/testing';
import { OwnersController } from './owners.controller';
import { UserService } from './users.service';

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

  it('createOwner() should delegate to userService', async () => {
    const dto = { name: 'O', email: 'o@test.com', password: '123' };
    userService.createOwner.mockResolvedValue({ id: '1', ...dto } as any);
    const res = await controller.createOwner(dto);
    expect(userService.createOwner).toHaveBeenCalledWith(dto);
    expect(res).toHaveProperty('id', '1');
  });

  it('findAllOwners() should delegate with boolean parsed isActive', async () => {
    userService.findAllOwners.mockResolvedValue([] as any);
    await controller.findAllOwners('search', 'true');
    expect(userService.findAllOwners).toHaveBeenCalledWith('search', true);

    await controller.findAllOwners(undefined, undefined);
    expect(userService.findAllOwners).toHaveBeenCalledWith(
      undefined,
      undefined,
    );
  });

  it('findOwnerById() should delegate to userService', async () => {
    userService.findOwnerById.mockResolvedValue({ id: '1' } as any);
    const res = await controller.findOwnerById('1');
    expect(userService.findOwnerById).toHaveBeenCalledWith('1');
    expect(res).toEqual({ id: '1' });
  });

  it('updateOwner() should delegate to userService', async () => {
    const dto = { name: 'New' };
    userService.updateOwner.mockResolvedValue({ id: '1' } as any);
    const res = await controller.updateOwner('1', dto);
    expect(userService.updateOwner).toHaveBeenCalledWith('1', dto);
    expect(res).toEqual({ id: '1' });
  });

  it('toggleOwnerStatus() should delegate to userService', async () => {
    const dto = { isActive: false };
    userService.toggleOwnerStatus.mockResolvedValue({
      id: '1',
      isActive: false,
    } as any);
    const res = await controller.toggleOwnerStatus('1', dto);
    expect(userService.toggleOwnerStatus).toHaveBeenCalledWith('1', dto);
    expect(res).toEqual({ id: '1', isActive: false });
  });

  it('resetOwnerPassword() should delegate to userService', async () => {
    const dto = { newPassword: 'p' };
    userService.resetOwnerPassword.mockResolvedValue({ message: 'ok' });
    const res = await controller.resetOwnerPassword('1', dto);
    expect(userService.resetOwnerPassword).toHaveBeenCalledWith('1', dto);
    expect(res).toEqual({ message: 'ok' });
  });

  it('assignBinsToOwner() should delegate to userService', async () => {
    const dto = { binIds: ['b1'] };
    userService.assignBinsToOwner.mockResolvedValue({
      message: 'ok',
      assignedCount: 1,
      bins: [],
    });
    const res = await controller.assignBinsToOwner('1', dto);
    expect(userService.assignBinsToOwner).toHaveBeenCalledWith('1', dto);
    expect(res.assignedCount).toBe(1);
  });

  it('deleteOwner() should delegate to userService', async () => {
    userService.deleteOwner.mockResolvedValue({ message: 'deleted' });
    const res = await controller.deleteOwner('1');
    expect(userService.deleteOwner).toHaveBeenCalledWith('1');
    expect(res).toEqual({ message: 'deleted' });
  });
});
