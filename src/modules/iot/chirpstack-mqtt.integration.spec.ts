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

        socket.write(
          mqttPacket.generate(
            {
              cmd: 'suback',
              messageId: packet.messageId,
              granted: packet.subscriptions.map(() => 1),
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
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false'; // persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150'; // fast reconnect for test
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
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        if (key === 'CHIRPSTACK_MQTT_CLIENT_ID') return clientId;
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'true'; // NON-persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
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

    // 1. Initial state: DB fails with deadlock/outage
    let shouldFail = true;
    mockIotService = {
      handleChirpstackEvent: jest.fn().mockImplementation(() => {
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

    // Wait for retries to fail
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Verify retries occurred but NO PUBACK was sent to the broker
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(2); // 2 bounded retries
    expect(broker.receivedPubacks.length).toBe(0);

    // 3. Database recovers
    shouldFail = false;

    // 4. Simulate network interruption / reconnect
    broker.dropClient(clientId);
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Client reconnects automatically via reconnect period (150ms)
    await new Promise((resolve) => setTimeout(resolve, 350));

    // 5. Verify the broker redelivered the unacknowledged message and it was successfully ingested and PUBACKed!
    expect(broker.receivedPubacks.length).toBe(1);
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledTimes(3); // 2 initial failed + 1 successful on redelivery
  });

  it('INTEGRATION: default client ID (unset CHIRPSTACK_MQTT_CLIENT_ID) remains durable across process restart and receives queued QoS 1 messages', async () => {
    mockIotService = {
      handleChirpstackEvent: jest.fn().mockResolvedValue({
        status: 'acknowledged',
        message: 'Processed',
      }),
    };

    // Config with CHIRPSTACK_MQTT_CLIENT_ID UNSET (the documented default)
    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CHIRPSTACK_MQTT_ENABLED') return 'true';
        if (key === 'CHIRPSTACK_MQTT_BROKER_URL')
          return `mqtt://127.0.0.1:${brokerPort}`;
        if (key === 'CHIRPSTACK_MQTT_TOPIC')
          return 'application/+/device/+/event/+';
        // Note: CHIRPSTACK_MQTT_CLIENT_ID is intentionally undefined to use the default ID
        if (key === 'CHIRPSTACK_MQTT_CLEAN_SESSION') return 'false'; // persistent session
        if (key === 'CHIRPSTACK_MQTT_QOS') return '1';
        if (key === 'CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
          return '86400';
        if (key === 'CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS') return '150';
        return undefined;
      }),
    };

    // 1. Process 1 starts up
    const module1: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    const service1 = module1.get<ChirpstackMqttService>(ChirpstackMqttService);
    service1.onApplicationBootstrap();

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(service1.getStatus().isConnected).toBe(true);

    const defaultClientId = service1.getClientId();
    expect(defaultClientId).toMatch(/^smartbin-sub-/);
    // Crucial: Client ID must NOT contain PID so it survives process restarts
    expect(defaultClientId).not.toMatch(new RegExp(`-${process.pid}$`));

    // 2. Simulate process 1 shutdown / restart (e.g. systemd or PM2 restart)
    // Disconnect gracefully so broker maintains clean: false session
    service1.disconnect(false);
    await new Promise((resolve) => setTimeout(resolve, 60));

    // 3. While process is down during restart, broker receives and queues QoS 1 uplink
    const restartDevEui = '0080e115061b8888';
    const restartTopic = `application/smartbin/device/${restartDevEui}/event/up`;
    const restartPayload = {
      deduplicationId: 'dedup-restart-recovery-001',
      time: new Date().toISOString(),
      devEui: restartDevEui,
      object: { fillLevel: 77 },
    };

    broker.publish(
      restartTopic,
      Buffer.from(JSON.stringify(restartPayload)),
      1,
    );

    // Verify message has not been handled yet (subscriber is down)
    expect(mockIotService.handleChirpstackEvent).not.toHaveBeenCalled();

    // 4. Process 2 starts up (simulating the new process after restart)
    // Process 2 uses the exact same environment / durable replica identity with CHIRPSTACK_MQTT_CLIENT_ID unset
    const module2: TestingModule = await Test.createTestingModule({
      providers: [
        ChirpstackMqttService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: IotService, useValue: mockIotService },
      ],
    }).compile();

    service = module2.get<ChirpstackMqttService>(ChirpstackMqttService);
    // Verify Process 2 generates the exact same durable client ID as Process 1
    expect(service.getClientId()).toBe(defaultClientId);

    service.onApplicationBootstrap();

    // Wait for connection and replay of queued messages from the persistent session
    await new Promise((resolve) => setTimeout(resolve, 350));

    // 5. Verify the broker delivered the message queued during the outage to the new process instance!
    expect(mockIotService.handleChirpstackEvent).toHaveBeenCalledWith(
      'up',
      expect.objectContaining({
        deduplicationId: 'dedup-restart-recovery-001',
        devEui: restartDevEui,
        object: expect.objectContaining({ fillLevel: 77 }),
      }),
    );
  });
});
