import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as net from 'net';
import * as mqttPacket from 'mqtt-packet';
import { ChirpstackMqttService } from './chirpstack-mqtt.service';
import { IotService } from './iot.service';

/**
 * Lightweight embedded MQTT broker implementation using Node net server and mqtt-packet.
 * Models MQTT 3.1.1/5.0 persistent sessions (clean: false) and broker-side QoS 1 queueing.
 */
class EmbeddedMqttBroker {
  private server: net.Server;
  private port: number = 0;
  private sockets = new Map<string, net.Socket>();
  private sessions = new Map<
    string,
    {
      clean: boolean;
      subscriptions: Map<string, number>;
      queue: Array<{
        cmd: 'publish';
        topic: string;
        payload: Buffer;
        qos: 1;
        messageId: number;
        dup: boolean;
        retain: boolean;
      }>;
      unacked: Map<
        number,
        {
          cmd: 'publish';
          topic: string;
          payload: Buffer;
          qos: 1;
          messageId: number;
          dup: boolean;
          retain: boolean;
        }
      >;
    }
  >();
  public receivedPubacks: any[] = [];
  public rejectSubscriptions = false;
  private nextMsgId = 100;

  constructor() {
    this.server = net.createServer((socket) => this.handleSocket(socket));
  }

  private handleSocket(socket: net.Socket) {
    const parser = mqttPacket.parser();
    let clientIdentifier: string | null = null;

    socket.on('data', (chunk) => parser.parse(chunk));

    socket.on('close', () => {
      if (clientIdentifier) {
        this.sockets.delete(clientIdentifier);
        const session = this.sessions.get(clientIdentifier);
        if (session && session.clean) {
          this.sessions.delete(clientIdentifier);
        }
      }
    });

    parser.on('packet', (packet: any) => {
      if (packet.cmd === 'connect') {
        clientIdentifier = packet.clientId;
        this.sockets.set(clientIdentifier!, socket);

        let session = this.sessions.get(clientIdentifier!);
        let sessionPresent = false;

        if (!packet.clean && session) {
          sessionPresent = true;
        } else {
          session = {
            clean: packet.clean,
            subscriptions: new Map(),
            queue: [],
            unacked: new Map(),
          };
          this.sessions.set(clientIdentifier!, session);
        }

        // Return MQTT 5 CONNACK
        socket.write(
          mqttPacket.generate(
            {
              cmd: 'connack',
              reasonCode: 0,
              returnCode: 0,
              sessionPresent,
            },
            { protocolVersion: 5 },
          ),
        );

        // If reconnecting with persistent session, deliver unacked and queued QoS 1 messages
        if (sessionPresent && session) {
          const clientSession = session;
          setTimeout(() => {
            if (clientIdentifier && this.sockets.has(clientIdentifier)) {
              for (const unackedMsg of clientSession.unacked.values()) {
                socket.write(
                  mqttPacket.generate(
                    { ...unackedMsg, dup: true },
                    { protocolVersion: 5 },
                  ),
                );
              }
              while (clientSession.queue.length > 0) {
                const queuedMsg = clientSession.queue.shift();
                if (queuedMsg) {
                  clientSession.unacked.set(queuedMsg.messageId, queuedMsg);
                  socket.write(
                    mqttPacket.generate(queuedMsg, { protocolVersion: 5 }),
                  );
                }
              }
            }
          }, 30);
        }
      } else if (packet.cmd === 'subscribe') {
        const session = clientIdentifier
          ? this.sessions.get(clientIdentifier)
          : undefined;
        if (session) {
          packet.subscriptions.forEach(
            (sub: { topic: string; qos: number }) => {
              session.subscriptions.set(sub.topic, sub.qos);
            },
          );
        }

        const grantCode = this.rejectSubscriptions ? 128 : 1;
        socket.write(
          mqttPacket.generate(
            {
              cmd: 'suback',
              messageId: packet.messageId,
              granted: packet.subscriptions.map(() => grantCode),
            },
            { protocolVersion: 5 },
          ),
        );
      } else if (packet.cmd === 'puback') {
        // Subscriber acknowledged receipt of QoS 1 message
        this.receivedPubacks.push(packet);
        if (clientIdentifier) {
          const session = this.sessions.get(clientIdentifier);
          if (session) {
            session.unacked.delete(packet.messageId);
          }
        }
      }
    });
  }

  /**
   * Forcibly drop the connection to a specific client to simulate broker connection interruption.
   */
  dropClient(clientId: string) {
    const socket = this.sockets.get(clientId);
    if (socket) {
      socket.destroy();
      this.sockets.delete(clientId);
    }
  }

  /**
   * Publish a message to the broker.
   * If the subscriber is offline and has a persistent session (clean: false), queue the message.
   */
  publish(topic: string, payload: Buffer, qos: 1 = 1) {
    for (const [clientId, session] of this.sessions.entries()) {
      const isSubscribed = Array.from(session.subscriptions.keys()).some(
        (sub) => this.matchTopic(sub, topic),
      );

      if (!isSubscribed) continue;

      const socket = this.sockets.get(clientId);
      const msg = {
        cmd: 'publish' as const,
        topic,
        payload,
        qos: 1 as const,
        messageId: this.nextMsgId++,
        dup: false,
        retain: false,
      };

      if (socket && !socket.destroyed) {
        if (!session.clean && qos > 0) {
          session.unacked.set(msg.messageId, msg);
        }
        socket.write(mqttPacket.generate(msg, { protocolVersion: 5 }));
      } else if (!session.clean && qos > 0) {
        // Queue QoS 1 event for persistent subscriber across reconnection
        session.queue.push(msg);
      }
    }
  }

  private matchTopic(pattern: string, topic: string): boolean {
    const patternParts = pattern.split('/');
    const topicParts = topic.split('/');

    for (let i = 0; i < patternParts.length; i++) {
      if (patternParts[i] === '#') return true;
      if (patternParts[i] === '+') continue;
      if (patternParts[i] !== topicParts[i]) return false;
    }
    return patternParts.length === topicParts.length;
  }

  start(): Promise<number> {
    return new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = (this.server.address() as net.AddressInfo).port;
        resolve(this.port);
      });
    });
  }

  stop(): Promise<void> {
    return new Promise((resolve) => {
      for (const socket of this.sockets.values()) {
        socket.destroy();
      }
      this.server.close(() => resolve());
    });
  }
}

describe('ChirpstackMqttService Integration - Persistent Session & Reconnect Queueing', () => {
  let broker: EmbeddedMqttBroker;
  let brokerPort: number;
  let service: ChirpstackMqttService;
  let mockIotService: { handleChirpstackEvent: jest.Mock };

  beforeAll(async () => {
    broker = new EmbeddedMqttBroker();
    brokerPort = await broker.start();
  });

  afterAll(async () => {
    await broker.stop();
  });

  afterEach(() => {
    if (service) {
      service.disconnect(true);
    }
  });

  it('INTEGRATION: delivers QoS 1 events published during network disconnection when clean: false is used', async () => {
    const clientId = 'smartbin-subscriber-integration-test';

    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'acknowledged',
        message: 'Processed',
      }),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false'; // persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150'; // fast reconnect for test
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = module.get<ChirpstackMqttService>(ChirpstackMqttService);

    // 1. Initial Connection: subscriber connects and subscribes
    service.onApplicationBootstrap();

    // Wait for initial connection and subscription to complete
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(service.getStatus().isConnected).toBe(true);

    // 2. Simulate broker connection drop / network disconnection
    broker.dropClient(clientId);

    // Wait a brief moment for socket close
    await new Promise((resolve) => setTimeout(resolve, 50));

    // 3. While disconnected: ChirpStack publishes a QoS 1 uplink event
    const offlineDevEui = '0080e115061bf98c';
    const offlineTopic = `application/smartbin/device/${offlineDevEui}/event/up`;
    const offlinePayload = {
      deduplicationId: 'dedup-offline-recovery-001',
      time: new Date().toISOString(),
      deviceInfo: {
        tenantId: 'tenant-1',
        applicationId: 'smartbin',
        deviceName: `Bin-${offlineDevEui}`,
        devEui: offlineDevEui,
      },
      devEui: offlineDevEui,
      fPort: 1,
      data: '',
      object: {
        fillLevel: 85,
        battery: 91,
      },
    };

    broker.publish(
      offlineTopic,
      Buffer.from(JSON.stringify(offlinePayload)),
      1,
    );

    // Verify that while disconnected, the message has not been handled yet
    expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();

    // 4. Client automatically reconnects via configured 150ms reconnect period
    // Wait for automatic reconnect and replay of queued persistent messages
    await new Promise((resolve) => setTimeout(resolve, 350));

    // 5. Verify that the QoS 1 message published while offline was retained by broker and processed!
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(1);
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
      'up',
      expect.objectContaining({
        deduplicationId: 'dedup-offline-recovery-001',
        devEui: offlineDevEui,
        object: expect.objectContaining({
          fillLevel: 85,
          battery: 91,
        }),
      }),
    );
  });

  it('INTEGRATION: contrast test - events published while disconnected are lost when clean: true', async () => {
    const clientId = 'smartbin-subscriber-clean-test';

    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'acknowledged',
        message: 'Processed',
      }),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'true'; // NON-persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = module.get<ChirpstackMqttService>(ChirpstackMqttService);

    service.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(service.getStatus().isConnected).toBe(true);

    // Drop connection
    broker.dropClient(clientId);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Publish while offline with clean: true (session destroyed on broker)
    broker.publish(
      'application/smartbin/device/lost-dev-001/event/up',
      Buffer.from(JSON.stringify({ deduplicationId: 'lost-1' })),
      1,
    );

    // Wait for reconnect
    await new Promise((resolve) => setTimeout(resolve, 350));

    // Message was permanently lost due to clean session
    expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
  });

  it('INTEGRATION: unacknowledged QoS 1 message is redelivered on reconnect after processing failure (no premature PUBACK)', async () => {
    const clientId = 'smartbin-subscriber-retry-redelivery-test';
    broker.receivedPubacks = [];

    // 1. Initial state: DB fails with deadlock/outage.
    //    A latch resolves as soon as the 2nd (final) retry attempt is made,
    //    providing a deterministic signal that the retry loop has exhausted.
    let shouldFail = true;
    let retryLatchResolve: () => void;
    const retryLatch = new Promise<void>((res) => {
      retryLatchResolve = res;
    });
    let callCount = 0;

    mockIotService = {
      handleChirpstackEvent: jest.fn().mockImplementation(() => {
        callCount++;
        if (callCount >= 2) {
          // Signal that all bounded retries have been attempted
          retryLatchResolve();
        }
        if (shouldFail) {
          return Promise.reject(new Error('Simulated DB deadlock / outage'));
        }
        return Promise.resolve({
          status: 'acknowledged',
          message: 'Processed',
        });
      }),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false'; // persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        if (key === 'CHIRPSTACK_MQTT_MAX_RETRIES') return '2';
        if (key === 'CHIRPSTACK_MQTT_RETRY_DELAY_MS') return '10';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = module.get<ChirpstackMqttService>(ChirpstackMqttService);
    service.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(service.getStatus().isConnected).toBe(true);

    // 2. Broker publishes QoS 1 message
    const redeliveryDevEui = '0080e115061b9999';
    const topic = `application/smartbin/device/${redeliveryDevEui}/event/up`;
    broker.publish(
      topic,
      Buffer.from(
        JSON.stringify({
          deduplicationId: 'dedup-fail-redeliver-001',
          devEui: redeliveryDevEui,
          object: { fillLevel: 45 },
        }),
      ),
      1,
    );

    // Wait for all bounded retries to exhaust (latch fires on 2nd call).
    // Add a 200ms safety timeout in case of unexpected slowness under CI load.
    await Promise.race([
      retryLatch,
      new Promise((resolve) => setTimeout(resolve, 200)),
    ]);
    // Give the rejection a microtask cycle to propagate through handleIncomingMessageWithRetry
    await new Promise((resolve) => setTimeout(resolve, 20));

    // Verify NO PUBACK was sent to the broker during the failure window
    expect(broker.receivedPubacks.length).toBe(0);

    // 3. Database recovers
    shouldFail = false;

    // 4. The service itself forces a reconnect after retry exhaustion (no manual dropClient needed).
    //    Wait for automatic reconnect (150ms period) and broker redelivery of the unacknowledged message.
    await new Promise((resolve) => setTimeout(resolve, 600));

    // 5. Verify the broker redelivered the unacknowledged message and it was successfully ingested and PUBACKed!
    expect(broker.receivedPubacks.length).toBe(1);
    // At least 2 failed attempts + 1 successful redelivery
    expect(
      mockIotService.handleChirpstackEvent.mock.calls.length,
    ).toBeGreaterThanOrEqual(3);
  });

  it('UNIT: getClientId() throws when CHIRPSTACK_MQTT_CLIENT_ID is unset, no durable ordinal is present, and clean: false (persistent session)', async () => {
    // Finding 2 fix: refuse to start with a shared fallback client ID for persistent sessions.
    // This prevents multiple replicas from inadvertently sharing the same client ID and causing
    // continuous broker-eviction flap.
    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({ status: 'ok' }),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true';
        // CHIRPSTACK_MQTT_CLIENT_ID intentionally absent
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false'; // persistent session
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    const prevOrdinal = process.env.STATEFULSET_ORDINAL;
    const prevInstance = process.env.INSTANCE_ID;
    const prevPod = process.env.POD_NAME;
    try {
      // Ensure no durable identity env-vars are present
      delete process.env.STATEFULSET_ORDINAL;
      delete process.env.POD_ORDINAL;
      delete process.env.ORDINAL;
      delete process.env.REPLICA_INDEX;
      delete process.env.INSTANCE_ID;
      delete process.env.NODE_APP_INSTANCE;
      delete process.env.pm_id;
      delete process.env.POD_NAME;

      const svc = m.get<ChirpstackMqttService>(ChirpstackMqttService);

      // getClientId() must throw for persistent sessions with no stable ID source
      expect(() => svc.getClientId()).toThrow(
        'CHIRPSTACK_MQTT_CLIENT_ID is not configured',
      );

      // getStatus() must NOT throw (it catches internally and returns '<unconfigured>')
      const status = svc.getStatus();
      expect(status.clientId).toBe('<unconfigured>');
      expect(status.isConnected).toBe(false);

      // onApplicationBootstrap() must not crash the process; connectMqtt catches the error
      svc.onApplicationBootstrap();
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(svc.getStatus().isConnected).toBe(false);
    } finally {
      if (prevOrdinal !== undefined)
        process.env.STATEFULSET_ORDINAL = prevOrdinal;
      if (prevInstance !== undefined) process.env.INSTANCE_ID = prevInstance;
      if (prevPod !== undefined) process.env.POD_NAME = prevPod;
    }
  });

  it('UNIT: getClientId() returns transient fallback and emits warning when CHIRPSTACK_MQTT_CLIENT_ID is unset and clean: true (clean session)', async () => {
    // With a clean session there is no per-replica broker queue, so a shared fallback ID is
    // safe (clean sessions are destroyed on disconnect and re-established fresh on reconnect).
    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true';
        // CHIRPSTACK_MQTT_CLIENT_ID intentionally absent
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'true';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: { handleChirpstackEvent: jest.fn() } },
      ],
    }).compile();

    const prevOrdinal = process.env.STATEFULSET_ORDINAL;
    const prevPod = process.env.POD_NAME;
    try {
      delete process.env.STATEFULSET_ORDINAL;
      delete process.env.POD_ORDINAL;
      delete process.env.ORDINAL;
      delete process.env.REPLICA_INDEX;
      delete process.env.INSTANCE_ID;
      delete process.env.NODE_APP_INSTANCE;
      delete process.env.pm_id;
      delete process.env.POD_NAME;

      const svc = m.get<ChirpstackMqttService>(ChirpstackMqttService);
      // Should return the stable fallback without throwing
      expect(svc.getClientId()).toBe('smartbin-backend-subscriber');
    } finally {
      if (prevOrdinal !== undefined)
        process.env.STATEFULSET_ORDINAL = prevOrdinal;
      if (prevPod !== undefined) process.env.POD_NAME = prevPod;
    }
  });

  it('INTEGRATION: replacement container/Pod with StatefulSet ordinal receives QoS 1 messages queued during container replacement', async () => {
    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'acknowledged',
        message: 'Processed',
      }),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false';
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const prevOrdinal = process.env.STATEFULSET_ORDINAL;
    const prevPod = process.env.POD_NAME;
    try {
      // 1. Pod 0 starts with StatefulSet ordinal
      process.env.STATEFULSET_ORDINAL = '0';
      process.env.POD_NAME = 'smartbin-be-0';

      const module1: TestingModule = await Test.createTestingModule({
        providers: [
          ChirpstackMqttService,
          { provide: ConfigService, useValue: mockConfigService },
          { provide: IotService, useValue: mockIotService },
        ],
      }).compile();

      const service1 = module1.get<ChirpstackMqttService>(
        ChirpstackMqttService,
      );
      service1.onApplicationBootstrap();

      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(service1.getStatus().isConnected).toBe(true);
      expect(service1.getClientId()).toBe('smartbin-sub-0');

      // 2. Pod 0 is evicted/restarted during rollout
      service1.disconnect(false);
      await new Promise((resolve) => setTimeout(resolve, 60));

      // 3. Broker queues QoS 1 message while pod is down
      const restartDevEui = '0080e115061b9999';
      const restartTopic = `application/smartbin/device/${restartDevEui}/event/up`;
      const restartPayload = {
        deduplicationId: 'dedup-statefulset-recovery-001',
        time: new Date().toISOString(),
        devEui: restartDevEui,
        object: { fillLevel: 88 },
      };

      broker.publish(
        restartTopic,
        Buffer.from(JSON.stringify(restartPayload)),
        1,
      );

      // 4. Replacement Pod starts with same ordinal
      const module2: TestingModule = await Test.createTestingModule({
        providers: [
          ChirpstackMqttService,
          { provide: ConfigService, useValue: mockConfigService },
          { provide: IotService, useValue: mockIotService },
        ],
      }).compile();

      service = module2.get<ChirpstackMqttService>(ChirpstackMqttService);
      expect(service.getClientId()).toBe('smartbin-sub-0');

      service.onApplicationBootstrap();
      await new Promise((resolve) => setTimeout(resolve, 350));

      // 5. Verify the replacement pod received the queued QoS 1 uplink!
      expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
        'up',
        expect.objectContaining({
          deduplicationId: 'dedup-statefulset-recovery-001',
          devEui: restartDevEui,
          object: expect.objectContaining({ fillLevel: 88 }),
        }),
      );
    } finally {
      if (prevOrdinal !== undefined) {
        process.env.STATEFULSET_ORDINAL = prevOrdinal;
      } else {
        delete process.env.STATEFULSET_ORDINAL;
      }
      if (prevPod !== undefined) {
        process.env.POD_NAME = prevPod;
      } else {
        delete process.env.POD_NAME;
      }
    }
  });

  it('UNIT: connectMqtt() aborts and does not call mqtt.connect when credentials are absent and anonymous mode is not enabled', async () => {
    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return 'test-no-creds-abort';
        // No CHIRPSTACK_MQTT_USERNAME, no CHIRPSTACK_MQTT_PASSWORD, no CHIRPSTACK_MQTT_ALLOW_ANONYMOUS
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: { handleChirpstackEvent: jest.fn() } },
      ],
    }).compile();

    const svc = m.get<ChirpstackMqttService>(ChirpstackMqttService);
    svc.connectMqtt(`mqtt://127.0.0.1:${brokerPort}`);
    // Service must not have established a client connection
    expect(svc.getStatus().isConnected).toBe(false);
    expect(svc.getStatus().isConnecting).toBe(false);
    svc.disconnect(true);
  });

  it('UNIT: connectMqtt() proceeds when CHIRPSTACK_MQTT_ALLOW_ANONYMOUS=true and credentials are absent', async () => {
    const clientId = 'smartbin-subscriber-anon-test';
    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_ANONYMOUS') return 'true';
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'true';
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        // No USERNAME / PASSWORD
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: { handleChirpstackEvent: jest.fn() } },
      ],
    }).compile();

    service = m.get<ChirpstackMqttService>(ChirpstackMqttService);
    service.onApplicationBootstrap();

    // Allow time for TCP handshake to complete
    await new Promise((resolve) => setTimeout(resolve, 200));

    // With ALLOW_ANONYMOUS=true the client must have connected successfully
    expect(service.getStatus().isConnected).toBe(true);
  });

  it('INTEGRATION: malformed MQTT payload with numeric devEui is acknowledged and quarantined, preventing head-of-line blocking', async () => {
    const clientId = 'smartbin-poison-msg-test';
    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false';
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = m.get<ChirpstackMqttService>(ChirpstackMqttService);
    service.onApplicationBootstrap();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(service.getStatus().isConnected).toBe(true);

    broker.receivedPubacks = [];
    mockIotService.handleChirpstackEvent.mockClear();

    // 1. Publish malformed QoS 1 message (numeric devEui)
    const malformedTopic = 'application/smartbin/device/malformed/event/up';
    broker.publish(
      malformedTopic,
      Buffer.from(
        JSON.stringify({ deduplicationId: 'poison-001', devEui: 12345 }),
      ),
      1,
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    // Message must be acknowledged with PUBACK to remove it from broker session
    expect(broker.receivedPubacks.length).toBe(1);
    // Malformed message must NOT reach IotService
    expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();
    // Subscriber must remain connected (no infinite reconnect loop)
    expect(service.getStatus().isConnected).toBe(true);

    // 2. Publish valid subsequent telemetry behind it
    const validDevEui = '0080e115061bffff';
    const validTopic = `application/smartbin/device/${validDevEui}/event/up`;
    broker.publish(
      validTopic,
      Buffer.from(
        JSON.stringify({
          deduplicationId: 'valid-002',
          devEui: validDevEui,
          object: { fillLevel: 60, battery: 95 },
        }),
      ),
      1,
    );

    await new Promise((resolve) => setTimeout(resolve, 100));

    // Valid message must be processed successfully (head-of-line blocking resolved!)
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(1);
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
      'up',
      expect.objectContaining({
        deduplicationId: 'valid-002',
        devEui: validDevEui,
      }),
    );
    expect(broker.receivedPubacks.length).toBe(2);
  });

  it('INTEGRATION: broker-rejected subscription (QoS 128) marks isSubscribed false and triggers controlled reconnect until broker ACL is restored', async () => {
    const clientId = 'smartbin-acl-recovery-test';
    // Reject subscription initially (simulating broker ACL denial)
    broker.rejectSubscriptions = true;

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_ALLOW_INSECURE_TRANSPORT') return 'true'; // local test broker only
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false';
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        if (key === 'CHIRPSTACK_MQTT_SUBSCRIBE_RETRY_DELAY_MS') return '50';
        if (key === 'CHIRPSTACK_MQTT_USERNAME') return 'testuser';
        if (key === 'CHIRPSTACK_MQTT_PASSWORD') return 'testpass';
        return undefined;
      }),
    };

    const m = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = m.get<ChirpstackMqttService>(ChirpstackMqttService);
    service.onApplicationBootstrap();

    // Wait for connect and rejected subscribe
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(service.getStatus().isConnected).toBe(true);
    expect(service.getStatus().isSubscribed).toBe(false);

    // Operator fixes broker ACL
    broker.rejectSubscriptions = false;

    // Wait for controlled reconnect (50ms delay + 150ms reconnect period)
    await new Promise((resolve) => setTimeout(resolve, 350));

    // Subscription must now be granted and active!
    expect(service.getStatus().isSubscribed).toBe(true);
  });
});
