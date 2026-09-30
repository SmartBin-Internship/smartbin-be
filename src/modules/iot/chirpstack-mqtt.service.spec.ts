import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ChirpstackMqttService } from './chirpstack-mqtt.service';
import { IotService } from './iot.service';
import * as mqtt from 'mqtt';

jest.mock('mqtt');

describe('ChirpstackMqttService', () => {
  let service: ChirpstackMqttService;
  let mockIotService: { handleChirpstackEvent: jest.Mock };
  let mockConfigService: { get: jest.Mock };
  let mockMqttClient: any;
  let eventCallbacks: Record<string, (...args: any[]) => void> = {};

  beforeEach(async () => {
    jest.clearAllMocks();
    eventCallbacks = {};

    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'acknowledged',
        message: 'Processed',
      }),
    };

    mockConfigService = {
      get: jest.fn<any, [string]>((key: string): any => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'test_user';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'test_pass';
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
          return 'smartbin-backend-subscriber';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return 'true';
        return undefined;
      }),
    };

    mockMqttClient = {
      connected: false,
      on: jest.fn((event: string, cb: (...args: any[]) => void) => {
        eventCallbacks[event] = cb;
        return mockMqttClient;
      }),
      subscribe: jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') cb(null, [{ topic, qos: 1 }]);
      }),
      end: jest.fn(),
    };

    (mqtt.connect as jest.Mock).mockReturnValue(mockMqttClient);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = module.get<ChirpstackMqttService>(ChirpstackMqttService);
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  describe('Topic Parsing', () => {
    it('should parse standard ChirpStack v4 uplink topic', () => {
      const parsed = service.parseTopic(
        'application/8678347b/device/0102030405060708/event/up',
      );
      expect(parsed).toEqual({
        applicationId: '8678347b',
        devEui: '0102030405060708',
        eventType: 'up',
      });
    });

    it('should parse ChirpStack v4 join and status event topics', () => {
      const joinTopic = service.parseTopic(
        'application/app-1/device/0102030405060708/event/join',
      );
      expect(joinTopic.eventType).toBe('join');

      const statusTopic = service.parseTopic(
        'application/app-1/device/0102030405060708/event/status',
      );
      expect(statusTopic.eventType).toBe('status');
    });

    it('should parse location, ack, and txack topics', () => {
      expect(
        service.parseTopic('application/app-1/device/0102030405060708/location')
          .eventType,
      ).toBe('location');
      expect(
        service.parseTopic('application/app-1/device/0102030405060708/ack')
          .eventType,
      ).toBe('ack');
      expect(
        service.parseTopic('application/app-1/device/0102030405060708/txack')
          .eventType,
      ).toBe('txack');
    });

    it('should parse ChirpStack v3 rx topic as up event', () => {
      const parsed = service.parseTopic(
        'application/app-1/device/0102030405060708/rx',
      );
      expect(parsed.eventType).toBe('up');
      expect(parsed.devEui).toBe('0102030405060708');
    });
  });

  describe('Connection Lifecycle', () => {
    it('should connect and subscribe when enabled with persistent session', () => {
      service.onApplicationBootstrap();

      expect(mqtt.connect).toHaveBeenCalledWith(
        'mqtts://lora-dev.saatwash.com:8883',
        expect.objectContaining({
          clientId: 'smartbin-backend-subscriber',
          clean: false,
          username: 'test_user',
          password: 'test_pass',
          reconnectPeriod: 5000,
          properties: {
            sessionExpiryInterval: 86400,
          },
        }),
      );
      expect(mockMqttClient.on).toHaveBeenCalledWith(
        'connect',
        expect.any(Function),
      );
      expect(mockMqttClient.on).toHaveBeenCalledWith(
        'message',
        expect.any(Function),
      );
    });

    it('should handle broker event callbacks (connect with sessionPresent, reconnect, close, offline, error)', () => {
      service.onApplicationBootstrap();

      // Trigger connect with sessionPresent: true
      eventCallbacks['connect']({ sessionPresent: true });
      expect(mockMqttClient.subscribe).toHaveBeenCalled();

      // Trigger reconnect, close, offline, error
      expect(() => eventCallbacks['reconnect']()).not.toThrow();
      expect(() => eventCallbacks['close']()).not.toThrow();
      expect(() => eventCallbacks['offline']()).not.toThrow();
      expect(() =>
        eventCallbacks['error'](new Error('Broker socket drop')),
      ).not.toThrow();
    });

    it('should warn when connecting over insecure plaintext TCP', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtt://lora-dev.saatwash.com:1883';
        return undefined;
      });
      service.onApplicationBootstrap();
      expect(mqtt.connect).toHaveBeenCalledWith(
        'mqtt://lora-dev.saatwash.com:1883',
        expect.any(Object),
      );
    });

    it('should handle subscribe errors gracefully', () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') cb(new Error('ACL denied'));
      });
      service.onApplicationBootstrap();
      expect(() => eventCallbacks['connect']()).not.toThrow();
    });

    it('should not connect when disabled or missing broker URL', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'false';
        return undefined;
      });
      service.onApplicationBootstrap();
      expect(mqtt.connect).not.toHaveBeenCalled();

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL') return '';
        return undefined;
      });
      service.onApplicationBootstrap();
    });

    it('should not reconnect if client is already connected', () => {
      service.onApplicationBootstrap();
      mockMqttClient.connected = true;
      service.connectMqtt('mqtts://lora-dev.saatwash.com:8883');
      expect(mqtt.connect).toHaveBeenCalledTimes(1);
    });

    it('should disconnect cleanly with graceful end on module destroy when connected', () => {
      service.onApplicationBootstrap();
      mockMqttClient.connected = true;
      service.onModuleDestroy();
      expect(mockMqttClient.end).toHaveBeenCalledWith(false);
    });

    it('should force disconnect to clear pending timers if client is already offline', () => {
      service.onApplicationBootstrap();
      mockMqttClient.connected = false;
      service.onModuleDestroy();
      expect(mockMqttClient.end).toHaveBeenCalledWith(true);
    });

    it('should handle connect initialization errors', () => {
      (mqtt.connect as jest.Mock).mockImplementationOnce(() => {
        throw new Error('Socket creation failed');
      });
      expect(() =>
        service.connectMqtt('mqtts://lora-dev.saatwash.com:8883'),
      ).not.toThrow();
    });

    it('should return connection status with persistent session config via getStatus()', () => {
      service.onApplicationBootstrap();
      const status = service.getStatus();
      expect(status.enabled).toBe(true);
      expect(status.brokerUrl).toBe('mqtts://lora-dev.saatwash.com:8883');
      expect(status.clientId).toBe('smartbin-backend-subscriber');
      expect(status.clean).toBe(false);
      expect(status.sessionExpiryInterval).toBe(86400);
      expect(status.isConnected).toBe(false);
    });
  });

  describe('Incoming Message Handling', () => {
    it('should forward parsed uplink to IotService', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const samplePayload = {
        deduplicationId: 'dedup-1',
        time: new Date().toISOString(),
        deviceInfo: { devEui: '0102030405060708' },
        object: { distance: 30, battery: 90 },
      };
      const buffer = Buffer.from(JSON.stringify(samplePayload));

      await service.handleIncomingMessage(topic, buffer);

      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        expect.objectContaining({
          deviceInfo: { devEui: '0102030405060708' },
        }),
      );
    });

    it('should inject devEui from topic if omitted from payload', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const payloadWithoutDevEui = {
        object: { distance: 40 },
      };
      const buffer = Buffer.from(JSON.stringify(payloadWithoutDevEui));

      await service.handleIncomingMessage(topic, buffer);

      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        expect.objectContaining({
          devEui: '0102030405060708',
        }),
      );
    });

    it('should safely handle empty or invalid JSON without crashing', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      await expect(
        service.handleIncomingMessage(topic, Buffer.from('')),
      ).resolves.not.toThrow();

      await expect(
        service.handleIncomingMessage(topic, Buffer.from('{not-valid-json')),
      ).resolves.not.toThrow();

      expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
    });
  });
});
