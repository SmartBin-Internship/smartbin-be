import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { IotService } from './modules/iot/iot.service';
import { ChirpstackApiKeyGuard } from './common/guards/chirpstack-api-key.guard';

describe('AppController', () => {
  let appController: AppController;
  let mockIotService: {
    handleChirpstackEvent: jest.Mock;
    verifyApiKey: jest.Mock;
  };
  let mockConfigService: {
    get: jest.Mock;
  };

  beforeEach(async () => {
    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'success',
        message: 'Processed',
      }),
      verifyApiKey: jest.fn(),
    };

    mockConfigService = {
      get: jest.fn(),
    };

    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        { provide: IotService, useValue: mockIotService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(appController.getHello()).toBe('Hello World!');
    });

    it('should acknowledge root webhook when iotService is not provided', async () => {
      const standaloneController = new AppController(
        new AppService(),
        undefined,
      );
      const res = await standaloneController.handleRootWebhook({}, 'up');
      expect(res).toEqual({ status: 'acknowledged' });
    });

    it('should forward event and payload to IotService when iotService is present', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
        object: { fillLevel: 55 },
      } as any;

      const result = await appController.handleRootWebhook(payload, 'up');

      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        payload,
      );
      expect(result).toEqual({ status: 'success', message: 'Processed' });
    });

    it('should default event to "up" if query param is omitted', async () => {
      const payload = {
        deviceInfo: { devEui: '0102030405060708' },
      } as any;

      await appController.handleRootWebhook(payload, undefined);

      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        payload,
      );
    });

    describe('Guard protection and endpoint security', () => {
      it('should have ChirpstackApiKeyGuard applied to handleRootWebhook', () => {
        const guards = Reflect.getMetadata(
          '__guards__',
          appController.handleRootWebhook,
        );
        expect(guards).toBeDefined();
        expect(guards).toContain(ChirpstackApiKeyGuard);
      });
    });
  });
});
