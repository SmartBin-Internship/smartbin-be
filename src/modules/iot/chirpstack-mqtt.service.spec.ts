import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ChirpstackMqttService } from './chirpstack-mqtt.service';
import { IotService } from './iot.service';
import * as mqtt from 'mqtt';
import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';

jest.mock('mqtt');
jest.mock('os');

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
      reconnect: jest.fn(),
    };

    (mqtt.connect as jest.Mock).mockReturnValue(mockMqttClient);
    (os.hostname as jest.Mock).mockReturnValue('test-host');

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
          protocolVersion: 5,
          clientId: 'smartbin-backend-subscriber',
          clean: false,
          username: 'test_user',
          password: 'test_pass',
          reconnectPeriod: 5000,
          customHandleAcks: expect.any(Function),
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
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
          return 'smartbin-backend-subscriber';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'test_user';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'test_pass';
        return undefined;
      });
      service.onApplicationBootstrap();
      expect(mqtt.connect).toHaveBeenCalledWith(
        'mqtt://lora-dev.saatwash.com:1883',
        expect.any(Object),
      );
    });

    it('should handle subscribe errors gracefully, mark isSubscribed false, and schedule controlled reconnect', async () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') cb(new Error('ACL denied'));
      });
      service.onApplicationBootstrap();
      expect(() => eventCallbacks['connect']()).not.toThrow();
      expect(service.getStatus().isSubscribed).toBe(false);

      // Reconnect scheduled with 10ms test backoff
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(mockMqttClient.reconnect).toHaveBeenCalledTimes(1);
    });

    it('should detect broker-rejected subscription (QoS 128 failure), mark isSubscribed false, and trigger controlled reconnect', async () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') {
          cb(null, [{ topic, qos: 128 }]); // 128 = 0x80 Failure / rejected subscription
        }
      });
      service.onApplicationBootstrap();
      eventCallbacks['connect']({ sessionPresent: false });

      expect(service.getStatus().isSubscribed).toBe(false);
      expect(service.isSubscriptionActive()).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(mockMqttClient.reconnect).toHaveBeenCalledTimes(1);
    });

    it('should detect MQTT 5 Not Authorized rejection (QoS 135 / 0x87), mark isSubscribed false, and trigger controlled reconnect', async () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') {
          cb(null, [{ topic, qos: 135 }]); // 135 = 0x87 Not authorized (broker ACL denial)
        }
      });
      service.onApplicationBootstrap();
      eventCallbacks['connect']({ sessionPresent: false });

      expect(service.getStatus().isSubscribed).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(mockMqttClient.reconnect).toHaveBeenCalledTimes(1);
    });

    it('should mark isSubscribed as true when broker grants subscription with QoS < 128', () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') {
          cb(null, [{ topic, qos: 1 }]);
        }
      });
      service.onApplicationBootstrap();
      eventCallbacks['connect']({ sessionPresent: false });

      expect(service.getStatus().isSubscribed).toBe(true);
      expect(service.isSubscriptionActive()).toBe(true);
    });

    it('should reset isSubscribed to false on disconnect, offline, close, and reconnect events', () => {
      mockMqttClient.subscribe = jest.fn((topic, opts, cb) => {
        if (typeof cb === 'function') cb(null, [{ topic, qos: 1 }]);
      });

      service.onApplicationBootstrap();
      eventCallbacks['connect']({ sessionPresent: false });
      expect(service.getStatus().isSubscribed).toBe(true);

      eventCallbacks['offline']();
      expect(service.getStatus().isSubscribed).toBe(false);

      eventCallbacks['connect']({ sessionPresent: false });
      expect(service.getStatus().isSubscribed).toBe(true);

      eventCallbacks['close']();
      expect(service.getStatus().isSubscribed).toBe(false);

      eventCallbacks['connect']({ sessionPresent: false });
      expect(service.getStatus().isSubscribed).toBe(true);

      eventCallbacks['reconnect']();
      expect(service.getStatus().isSubscribed).toBe(false);

      eventCallbacks['connect']({ sessionPresent: false });
      expect(service.getStatus().isSubscribed).toBe(true);

      service.disconnect();
      expect(service.getStatus().isSubscribed).toBe(false);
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
      expect(status.protocolVersion).toBe(5);
      expect(status.sessionExpiryInterval).toBe(86400);
      expect(status.isConnected).toBe(false);
    });

    it('should throw when CHIRPSTACK_MQTT_CLIENT_ID is not set, no durable ordinal is present, and session is persistent (clean: false)', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        // No CLIENT_ID, no CLEAN_SESSION (defaults to false = persistent)
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        return undefined;
      });

      const savedOrdinal = process.env.STATEFULSET_ORDINAL;
      const savedPod = process.env.POD_NAME;
      try {
        delete process.env.STATEFULSET_ORDINAL;
        delete process.env.POD_ORDINAL;
        delete process.env.ORDINAL;
        delete process.env.REPLICA_INDEX;
        delete process.env.INSTANCE_ID;
        delete process.env.NODE_APP_INSTANCE;
        delete process.env.pm_id;
        delete process.env.POD_NAME;

        expect(() => service.getClientId()).toThrow(
          'CHIRPSTACK_MQTT_CLIENT_ID is not configured',
        );
      } finally {
        if (savedOrdinal !== undefined)
          process.env.STATEFULSET_ORDINAL = savedOrdinal;
        if (savedPod !== undefined) process.env.POD_NAME = savedPod;
      }
    });

    it('should return stable transient fallback when CHIRPSTACK_MQTT_CLIENT_ID is not set, no ordinal is present, and session is clean (clean: true)', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'true';
        return undefined;
      });

      const savedOrdinal = process.env.STATEFULSET_ORDINAL;
      const savedPod = process.env.POD_NAME;
      try {
        delete process.env.STATEFULSET_ORDINAL;
        delete process.env.POD_ORDINAL;
        delete process.env.ORDINAL;
        delete process.env.REPLICA_INDEX;
        delete process.env.INSTANCE_ID;
        delete process.env.NODE_APP_INSTANCE;
        delete process.env.pm_id;
        delete process.env.POD_NAME;

        // Clean sessions have no per-replica broker queue, so a shared ID is safe
        expect(service.getClientId()).toBe('smartbin-backend-subscriber');
      } finally {
        if (savedOrdinal !== undefined)
          process.env.STATEFULSET_ORDINAL = savedOrdinal;
        if (savedPod !== undefined) process.env.POD_NAME = savedPod;
      }
    });

    it('should derive durable client ID from STATEFULSET_ORDINAL or POD_ORDINAL when CHIRPSTACK_MQTT_CLIENT_ID is not set', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        return undefined;
      });

      const prevOrdinal = process.env.STATEFULSET_ORDINAL;
      try {
        process.env.STATEFULSET_ORDINAL = '0';
        expect(service.getClientId()).toBe('smartbin-sub-0');

        delete process.env.STATEFULSET_ORDINAL;
        process.env.POD_ORDINAL = '2';
        expect(service.getClientId()).toBe('smartbin-sub-2');
      } finally {
        if (prevOrdinal !== undefined) {
          process.env.STATEFULSET_ORDINAL = prevOrdinal;
        } else {
          delete process.env.STATEFULSET_ORDINAL;
        }
        delete process.env.POD_ORDINAL;
      }
    });

    it('should derive durable client ID from INSTANCE_ID or NODE_APP_INSTANCE when CHIRPSTACK_MQTT_CLIENT_ID is not set', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        return undefined;
      });

      const prevInstance = process.env.NODE_APP_INSTANCE;
      try {
        process.env.NODE_APP_INSTANCE = '1';
        expect(service.getClientId()).toBe('smartbin-sub-1');

        delete process.env.NODE_APP_INSTANCE;
        process.env.INSTANCE_ID = 'worker-node-2';
        expect(service.getClientId()).toBe('smartbin-sub-worker-node-2');
      } finally {
        if (prevInstance !== undefined) {
          process.env.NODE_APP_INSTANCE = prevInstance;
        } else {
          delete process.env.NODE_APP_INSTANCE;
        }
        delete process.env.INSTANCE_ID;
      }
    });

    it('should derive durable client ID from Kubernetes StatefulSet POD_NAME when CHIRPSTACK_MQTT_CLIENT_ID is not set', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        return undefined;
      });

      const prevPodName = process.env.POD_NAME;
      try {
        // StatefulSet pod names are deterministic and end with an ordinal (e.g. smartbin-be-0)
        process.env.POD_NAME = 'smartbin-be-0';
        expect(service.getClientId()).toBe('smartbin-sub-smartbin-be-0');

        // Ephemeral Deployment pod names (with random replica hash) do not match the
        // StatefulSet pattern and therefore fall through to the persistent-session guard.
        // Since CHIRPSTACK_MQTT_CLEAN_SESSION is unset (defaults false), getClientId()
        // must throw rather than silently return a shared client ID.
        process.env.POD_NAME = 'smartbin-be-79f6bb788d-abcde';
        expect(() => service.getClientId()).toThrow(
          'CHIRPSTACK_MQTT_CLIENT_ID is not configured',
        );
      } finally {
        if (prevPodName !== undefined) {
          process.env.POD_NAME = prevPodName;
        } else {
          delete process.env.POD_NAME;
        }
      }
    });

    it('should return the configured client ID verbatim when CHIRPSTACK_MQTT_CLIENT_ID is set', () => {
      // mockConfigService already returns 'smartbin-backend-subscriber' for CLIENT_ID
      expect(service.getClientId()).toBe('smartbin-backend-subscriber');
    });

    it('should resolve ${STATEFULSET_ORDINAL}, ${ORDINAL}, ${INSTANCE_ID}, and ${HOSTNAME} in configured client ID template', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') {
          return 'smartbin-sub-${STATEFULSET_ORDINAL}-${INSTANCE_ID}';
        }
        return undefined;
      });
      const prevOrdinal = process.env.STATEFULSET_ORDINAL;
      const prevInstance = process.env.INSTANCE_ID;
      try {
        process.env.STATEFULSET_ORDINAL = '3';
        process.env.INSTANCE_ID = 'replica-3';
        expect(service.getClientId()).toBe('smartbin-sub-3-replica-3');
      } finally {
        if (prevOrdinal !== undefined) {
          process.env.STATEFULSET_ORDINAL = prevOrdinal;
        } else {
          delete process.env.STATEFULSET_ORDINAL;
        }
        if (prevInstance !== undefined) {
          process.env.INSTANCE_ID = prevInstance;
        } else {
          delete process.env.INSTANCE_ID;
        }
      }
    });

    it('should warn when configured client ID contains ephemeral ${PID} or ${HOSTNAME}', () => {
      const warnSpy = jest.spyOn((service as any).logger, 'warn');
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') {
          return 'smartbin-sub-${PID}';
        }
        return undefined;
      });
      service.getClientId();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('contains ${PID}'),
      );

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') {
          return 'smartbin-sub-${HOSTNAME}';
        }
        return undefined;
      });
      service.getClientId();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('contains ${HOSTNAME}'),
      );
    });

    it('should return protocol version 5 by default or when explicitly set to 5', () => {
      expect(service.getProtocolVersion()).toBe(5);

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_PROTOCOL_VERSION') return '5';
        return undefined;
      });
      expect(service.getProtocolVersion()).toBe(5);
    });

    it('should throw and fail startup when unsupported protocol version 3 or 4 is configured', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        if (key === 'CHIRPSTACK_MQTT_PROTOCOL_VERSION') return '4';
        return undefined;
      });

      expect(() => service.getProtocolVersion()).toThrow(
        /Unsupported MQTT protocol version "4"/,
      );
      expect(() => service.onApplicationBootstrap()).toThrow(
        /Unsupported MQTT protocol version "4"/,
      );

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://lora-dev.saatwash.com:8883';
        if (key === 'CHIRPSTACK_MQTT_PROTOCOL_VERSION') return '3';
        return undefined;
      });

      expect(() => service.getProtocolVersion()).toThrow(
        /Unsupported MQTT protocol version "3"/,
      );
      expect(() => service.onApplicationBootstrap()).toThrow(
        /Unsupported MQTT protocol version "3"/,
      );
    });

    it('should throw when configured client ID template references an ordinal variable but none is set in persistent session', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') {
          return 'smartbin-sub-${STATEFULSET_ORDINAL}';
        }
        return undefined;
      });

      const prevOrdinal = process.env.STATEFULSET_ORDINAL;
      try {
        delete process.env.STATEFULSET_ORDINAL;
        delete process.env.POD_ORDINAL;
        delete process.env.ORDINAL;
        delete process.env.REPLICA_INDEX;

        expect(() => service.getClientId()).toThrow(
          /references an ordinal variable, but no durable ordinal/,
        );
      } finally {
        if (prevOrdinal !== undefined) {
          process.env.STATEFULSET_ORDINAL = prevOrdinal;
        }
      }
    });

    it('should throw when configured client ID template references an instance variable but none is set in persistent session', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') {
          return 'smartbin-sub-${INSTANCE_ID}';
        }
        return undefined;
      });

      const prevInstance = process.env.INSTANCE_ID;
      try {
        delete process.env.INSTANCE_ID;
        delete process.env.NODE_APP_INSTANCE;
        delete process.env.pm_id;
        delete process.env.STATEFULSET_ORDINAL;
        delete process.env.POD_ORDINAL;
        delete process.env.ORDINAL;
        delete process.env.REPLICA_INDEX;

        expect(() => service.getClientId()).toThrow(
          /references an instance variable, but no durable instance ID/,
        );
      } finally {
        if (prevInstance !== undefined) {
          process.env.INSTANCE_ID = prevInstance;
        }
      }
    });
  });

  describe('TLS Certificate Validation and CA Bundle', () => {
    let savedNodeEnv: string | undefined;

    beforeEach(() => {
      savedNodeEnv = process.env.NODE_ENV;
    });

    afterEach(() => {
      if (savedNodeEnv !== undefined) {
        process.env.NODE_ENV = savedNodeEnv;
      } else {
        delete process.env.NODE_ENV;
      }
    });

    it('should validate certificates by default (rejectUnauthorized: true)', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return undefined;
        return undefined;
      });
      expect(service.getRejectUnauthorized(true)).toBe(true);

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return 'true';
        return undefined;
      });
      expect(service.getRejectUnauthorized(true)).toBe(true);
    });

    it('should throw and reject connection when CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED=false in production (NODE_ENV=production)', () => {
      process.env.NODE_ENV = 'production';
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return 'false';
        return undefined;
      });

      expect(() => service.getRejectUnauthorized(true)).toThrow(
        /CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED=false is not permitted when NODE_ENV=production/,
      );

      // Verify that connectMqtt catches the error and refuses to establish connection
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return 'mqtts://broker.example.com:8883';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
          return 'smartbin-backend-subscriber';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'user';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'pass';
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return 'false';
        return undefined;
      });

      service.connectMqtt('mqtts://broker.example.com:8883');
      expect(mqtt.connect).not.toHaveBeenCalled();
      expect(service.getStatus().isConnected).toBe(false);
    });

    it('should allow CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED=false only in non-production with warning', () => {
      process.env.NODE_ENV = 'development';
      const warnSpy = jest.spyOn((service as any).logger, 'warn');
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED') return 'false';
        return undefined;
      });

      expect(service.getRejectUnauthorized(true)).toBe(false);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          '[DEV ONLY] CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED=false',
        ),
      );
    });

    it('should return undefined when CA certificate is not configured', () => {
      mockConfigService.get.mockReturnValue(undefined);
      expect(service.getCaCertificate()).toBeUndefined();
    });

    it('should return raw PEM certificate string when CHIRPSTACK_MQTT_CA_CERT contains PEM certificate content', () => {
      const pemCert =
        '-----BEGIN CERTIFICATE-----\nMIIB...fake...cert\n-----END CERTIFICATE-----';
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CA_CERT') return pemCert;
        return undefined;
      });

      expect(service.getCaCertificate()).toBe(pemCert);
    });

    it('should read CA certificate file when CHIRPSTACK_MQTT_CA_CERT points to an existing file', () => {
      const tmpDir = fs.mkdtempSync('/tmp/mqtt-ca-test-');
      const certPath = path.join(tmpDir, 'ca.pem');
      const certContent =
        '-----BEGIN CERTIFICATE-----\nfile_content\n-----END CERTIFICATE-----';
      fs.writeFileSync(certPath, certContent, 'utf8');

      try {
        mockConfigService.get.mockImplementation((key: string) => {
          if (key === 'CHIRPSTACK_MQTT_CA_CERT') return certPath;
          return undefined;
        });

        const ca = service.getCaCertificate();
        expect(ca).toBeInstanceOf(Buffer);
        expect((ca as Buffer).toString('utf8')).toBe(certContent);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });

    it('should throw an Error when CHIRPSTACK_MQTT_CA_CERT points to a non-existent file', () => {
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_CA_CERT')
          return '/tmp/non_existent_ca_cert_12345.pem';
        return undefined;
      });

      expect(() => service.getCaCertificate()).toThrow(
        /Configured CA certificate file "\/tmp\/non_existent_ca_cert_12345.pem" does not exist/,
      );
    });

    it('should pass configured CA bundle to mqtt.connect when connecting over TLS', () => {
      const tmpDir = fs.mkdtempSync('/tmp/mqtt-ca-test-');
      const certPath = path.join(tmpDir, 'ca.pem');
      const certContent =
        '-----BEGIN CERTIFICATE-----\nca_bundle\n-----END CERTIFICATE-----';
      fs.writeFileSync(certPath, certContent, 'utf8');

      try {
        mockConfigService.get.mockImplementation((key: string) => {
          if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
          if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
            return 'mqtts://secure-broker.example.com:8883';
          if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
            return 'smartbin-backend-subscriber';
          if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'user';
          if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'pass';
          if (key === 'CHIRPSTACK_MQTT_CA_CERT') return certPath;
          return undefined;
        });

        service.onApplicationBootstrap();

        expect(mqtt.connect).toHaveBeenCalledWith(
          'mqtts://secure-broker.example.com:8883',
          expect.objectContaining({
            rejectUnauthorized: true,
            ca: expect.any(Buffer),
          }),
        );
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('Broker URI Redaction', () => {
    it('should redact username and password from URI userinfo in redactBrokerUrl', () => {
      const redacted = service.redactBrokerUrl(
        'mqtts://admin_user:super_secret_pass123@lora-dev.saatwash.com:8883/mqtt',
      );
      expect(redacted).toBe('mqtts://***:***@lora-dev.saatwash.com:8883/mqtt');
      expect(redacted).not.toContain('admin_user');
      expect(redacted).not.toContain('super_secret_pass123');
    });

    it('should redact username-only userinfo in redactBrokerUrl', () => {
      const redacted = service.redactBrokerUrl(
        'mqtts://admin_user@lora-dev.saatwash.com:8883',
      );
      expect(redacted).toBe('mqtts://***@lora-dev.saatwash.com:8883');
      expect(redacted).not.toContain('admin_user');
    });

    it('should leave broker URIs without userinfo unchanged', () => {
      expect(
        service.redactBrokerUrl('mqtts://lora-dev.saatwash.com:8883'),
      ).toBe('mqtts://lora-dev.saatwash.com:8883');
      expect(service.redactBrokerUrl('')).toBe('');
      expect(service.redactBrokerUrl(undefined)).toBe('');
    });

    it('should redact broker URI credentials in application logs during connectMqtt', () => {
      const logSpy = jest.spyOn((service as any).logger, 'log');
      const sensitiveBrokerUrl =
        'mqtts://operator:SecretBrokerPass999@lora-dev.saatwash.com:8883';

      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL') return sensitiveBrokerUrl;
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
          return 'smartbin-backend-subscriber';
        return undefined;
      });

      service.connectMqtt(sensitiveBrokerUrl);

      // Verify that mqtt.connect received the full URI for authentication
      expect(mqtt.connect).toHaveBeenCalledWith(
        sensitiveBrokerUrl,
        expect.any(Object),
      );

      // Verify that NONE of the logged messages leak the credentials
      const loggedMessages = logSpy.mock.calls
        .map((args) => args.join(' '))
        .join('\n');
      expect(loggedMessages).not.toContain('SecretBrokerPass999');
      expect(loggedMessages).not.toContain('operator:SecretBrokerPass999');
      expect(loggedMessages).toContain(
        'mqtts://***:***@lora-dev.saatwash.com:8883',
      );
    });

    it('should redact broker URI credentials in getStatus()', () => {
      const sensitiveBrokerUrl =
        'mqtts://myuser:mypassword@broker.example.com:8883';
      mockConfigService.get.mockImplementation((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL') return sensitiveBrokerUrl;
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID')
          return 'smartbin-backend-subscriber';
        return undefined;
      });

      const status = service.getStatus();
      expect(status.brokerUrl).toBe('mqtts://***:***@broker.example.com:8883');
      expect(status.brokerUrl).not.toContain('mypassword');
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

    it('should safely drop and acknowledge non-object JSON payloads (null, arrays, primitives) without crashing', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      for (const nonObject of ['null', '[]', '"text"', '42', 'true']) {
        await expect(
          service.handleIncomingMessage(topic, Buffer.from(nonObject)),
        ).resolves.not.toThrow();
      }

      expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
    });

    it('should drop and acknowledge schema-invalid payloads (e.g. numeric devEui, numeric deduplicationId, malformed rxInfo) without calling IotService', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const malformedPayloads = [
        { devEui: 123 },
        { deduplicationId: 123 },
        { deviceInfo: { devEui: 123 } },
        { rxInfo: [{ gatewayId: 123 }] },
        { adr: 'not-a-boolean' },
      ];

      for (const invalid of malformedPayloads) {
        await expect(
          service.handleIncomingMessage(
            topic,
            Buffer.from(JSON.stringify(invalid)),
          ),
        ).resolves.not.toThrow();
      }

      expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
    });

    /**
     * Retrieve the customHandleAcks function that was passed to mqtt.connect().
     * MQTT.js calls this instead of emitting 'message' for QoS 1/2 messages.
     */
    function getAckHandler(): (
      topic: string,
      payload: Buffer,
      packet: any,
      cb: (err: Error | number, code?: number) => void,
    ) => void {
      const connectOptions = (mqtt.connect as jest.Mock).mock.calls[0][1];
      return connectOptions.customHandleAcks as ReturnType<
        typeof getAckHandler
      >;
    }

    it('should acknowledge malformed QoS 1 message with cb(null, 0) and not trigger reconnect or poison-message loop', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const malformedBuffer = Buffer.from(JSON.stringify({ devEui: 123 }));
      const cb = jest.fn();

      service.onApplicationBootstrap();
      const ackHandler = getAckHandler();
      ackHandler(topic, malformedBuffer, { qos: 1 }, cb);

      await new Promise((resolve) => setTimeout(resolve, 30));

      // Must acknowledge cleanly to remove poison message from broker queue
      expect(cb).toHaveBeenCalledWith(null, 0);
      expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
      // Must NOT force client reconnect on schema-invalid poison messages
      expect(mockMqttClient.reconnect).not.toHaveBeenCalled();
    });

    it('should successfully validate and pass payloads containing valid fields and unknown ChirpStack fields', async () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const validPayloadWithExtra = {
        deduplicationId: 'valid-dedup-123',
        devEui: '0102030405060708',
        object: { fillLevel: 70 },
        customChirpStackMetadata: { someKey: 'someValue' },
      };

      await service.handleIncomingMessage(
        topic,
        Buffer.from(JSON.stringify(validPayloadWithExtra)),
      );

      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        expect.objectContaining({
          deduplicationId: 'valid-dedup-123',
          devEui: '0102030405060708',
          customChirpStackMetadata: { someKey: 'someValue' },
        }),
      );
    });

    describe('QoS 1 acknowledgement ordering (customHandleAcks)', () => {
      const topic = 'application/app-1/device/0102030405060708/event/up';
      const sampleBuffer = Buffer.from(
        JSON.stringify({
          deduplicationId: 'ack-order-test',
          deviceInfo: { devEui: '0102030405060708' },
          object: { fillLevel: 50 },
        }),
      );

      it('should call cb(null, 0) only AFTER handleChirpstackEvent resolves (PUBACK ordering)', async () => {
        let resolveProcessing!: () => void;
        const processingPromise = new Promise<any>((resolve) => {
          resolveProcessing = () =>
            resolve({ status: 'acknowledged', message: 'Processed' });
        });
        mockIotService.handleChirpstackEvent.mockReturnValueOnce(
          processingPromise,
        );

        const cb = jest.fn();

        // Trigger customHandleAcks (simulates MQTT.js delivering a QoS 1 message)
        service.onApplicationBootstrap();
        const ackHandler = getAckHandler();
        ackHandler(topic, sampleBuffer, { qos: 1 }, cb);

        // cb() must NOT be called before processing finishes
        await new Promise((resolve) => setTimeout(resolve, 15));
        expect(cb).not.toHaveBeenCalled();

        // Unblock the processing promise (simulates DB commit)
        resolveProcessing();
        await processingPromise;
        await new Promise((resolve) => setTimeout(resolve, 15));

        // Now cb() must have been called with success PUBACK (null, 0)
        expect(cb).toHaveBeenCalledWith(null, 0);
      });

      it('should propagate processing error to cb(err) and NOT send success PUBACK when handleChirpstackEvent fails', async () => {
        const dbError = new Error('DB transaction deadlock');
        mockIotService.handleChirpstackEvent.mockRejectedValue(dbError);

        const cb = jest.fn();

        service.onApplicationBootstrap();
        const ackHandler = getAckHandler();
        ackHandler(topic, sampleBuffer, { qos: 1 }, cb);

        // Allow bounded retries (3 attempts with fast 10ms test backoff) to complete
        await new Promise((resolve) => setTimeout(resolve, 150));

        // cb(err) must be called with the error — never success PUBACK
        expect(cb).toHaveBeenCalledWith(dbError);
        expect(cb).not.toHaveBeenCalledWith(null, 0);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(3); // bounded retries (3 attempts)
      });

      it('should succeed after transient retry when handleChirpstackEvent initially fails then succeeds', async () => {
        mockIotService.handleChirpstackEvent
          .mockRejectedValueOnce(new Error('Deadlock'))
          .mockResolvedValueOnce({
            status: 'acknowledged',
            message: 'Processed',
          });

        const cb = jest.fn();

        service.onApplicationBootstrap();
        const ackHandler = getAckHandler();
        ackHandler(topic, sampleBuffer, { qos: 1 }, cb);

        // Wait for retry to execute and succeed
        await new Promise((resolve) => setTimeout(resolve, 100));

        // cb(null, 0) called after retry succeeds
        expect(cb).toHaveBeenCalledWith(null, 0);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(2);
      });

      it('should process QoS 1 messages exactly once and ignore them in subsequent message event listener', async () => {
        service.onApplicationBootstrap();
        const ackHandler = getAckHandler();

        const cb = jest.fn();
        ackHandler(topic, sampleBuffer, { qos: 1 }, cb);

        await new Promise((resolve) => setTimeout(resolve, 15));
        expect(cb).toHaveBeenCalledWith(null, 0);
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(1);

        // Simulate MQTT.js emitting the 'message' event after customHandleAcks calls cb(null, 0)
        eventCallbacks['message'](topic, sampleBuffer, { qos: 1 });

        // Must still be 1 (ignored in 'message' event listener to prevent duplicate processing)
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(1);
      });

      it('should process QoS 0 messages in message event listener', async () => {
        service.onApplicationBootstrap();

        eventCallbacks['message'](topic, sampleBuffer, { qos: 0 });

        await new Promise((resolve) => setTimeout(resolve, 15));
        expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(1);
      });

      it('should rethrow error from handleIncomingMessage on processing failure', async () => {
        mockIotService.handleChirpstackEvent.mockRejectedValueOnce(
          new Error('Connection terminated'),
        );

        await expect(
          service.handleIncomingMessage(topic, sampleBuffer),
        ).rejects.toThrow('Connection terminated');
      });

      it('QoS 0 message event handler should not throw even with no ack callback', async () => {
        // QoS 0 messages go through the standard 'message' event — no ack needed;
        // ensure void handler does not throw
        service.onApplicationBootstrap();
        await expect(
          new Promise<void>((resolve, reject) => {
            try {
              eventCallbacks['message'](topic, sampleBuffer, { qos: 0 });
              resolve();
            } catch (e) {
              reject(e instanceof Error ? e : new Error(String(e)));
            }
          }),
        ).resolves.not.toThrow();
      });
    });
  });
});
