import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as mqtt from 'mqtt';
import * as os from 'os';
import { IotService } from './iot.service';
import { ChirpStackUplinkDto } from './dto/chirpstack-uplink.dto';

export type MqttQoS = 0 | 1 | 2;

export interface ParsedTopicInfo {
  applicationId?: string;
  devEui?: string;
  eventType: string;
}

@Injectable()
export class ChirpstackMqttService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(ChirpstackMqttService.name);
  private client: mqtt.MqttClient | null = null;
  private isConnecting = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly iotService: IotService,
  ) {}

  onApplicationBootstrap() {
    const isEnabled = this.isMqttEnabled();
    const brokerUrl = this.getBrokerUrl();

    if (!isEnabled) {
      this.logger.log(
        'ChirpStack MQTT Socket service is disabled (CHIRPSTACK_MQTT_ENABLED != true).',
      );
      return;
    }

    if (!brokerUrl) {
      this.logger.warn(
        'ChirpStack MQTT service enabled, but CHIRPSTACK_MQTT_BROKER_URL is not set.',
      );
      return;
    }

    this.connectMqtt(brokerUrl);
  }

  onModuleDestroy() {
    this.disconnect();
  }

  private isMqttEnabled(): boolean {
    const val = this.configService.get<string>('CHIRPSTACK_MQTT_ENABLED');
    return val?.trim().toLowerCase() === 'true';
  }

  private getBrokerUrl(): string | undefined {
    return (
      this.configService.get<string>('CHIRPSTACK_MQTT_BROKER_URL')?.trim() ||
      undefined
    );
  }

  private getTopic(): string {
    return (
      this.configService.get<string>('CHIRPSTACK_MQTT_TOPIC')?.trim() ||
      'application/+/device/+/event/+'
    );
  }

  private getQos(): MqttQoS {
    const qosVal = parseInt(
      this.configService.get<string>('CHIRPSTACK_MQTT_QOS')?.trim() || '1',
      10,
    );
    return (qosVal >= 0 && qosVal <= 2 ? qosVal : 1) as MqttQoS;
  }

  /**
   * Configures a stable and unique client ID.
   * Persistent sessions (clean: false) require the client ID to remain stable across
   * reconnects and process restarts so the broker can correlate the subscription and
   * replay unacknowledged QoS 1 uplinks.
   *
   * When no explicit CHIRPSTACK_MQTT_CLIENT_ID is configured the ID is made unique
   * per replica by appending the hostname and PID. This prevents multiple replicas
   * from sharing the same ID, which would cause the broker to disconnect each
   * replica as the next one connects (continuous reconnect loop).
   */
  getClientId(): string {
    const configured = this.configService
      .get<string>('CHIRPSTACK_MQTT_CLIENT_ID')
      ?.trim();
    if (configured) {
      return configured;
    }
    // Generate a replica-unique fallback: hostname + PID ensures each process
    // gets its own MQTT session even when horizontally scaled.
    const hostname = os
      .hostname()
      .replace(/[^a-zA-Z0-9-]/g, '-')
      .slice(0, 23);
    return `smartbin-sub-${hostname}-${process.pid}`;
  }

  /**
   * Whether to use clean session. Defaults to false (persistent session) to ensure
   * broker queues QoS 1 events while subscriber reconnects.
   */
  isCleanSession(): boolean {
    const val = this.configService.get<string>('CHIRPSTACK_MQTT_CLEAN_SESSION');
    return val?.trim().toLowerCase() === 'true'; // Default is false (persistent session)
  }

  /**
   * MQTT session expiry interval in seconds (MQTT 5.0).
   * Dictates how long the broker queues QoS 1 events during subscriber disconnection.
   * Defaults to 86400 (24 hours).
   */
  getSessionExpiryInterval(): number {
    const val = parseInt(
      this.configService
        .get<string>('CHIRPSTACK_MQTT_SESSION_EXPIRY_INTERVAL_SECONDS')
        ?.trim() || '86400',
      10,
    );
    return isNaN(val) || val < 0 ? 86400 : val;
  }

  /**
   * Reconnect interval in milliseconds (default: 5000ms).
   */
  getReconnectPeriod(): number {
    const val = parseInt(
      this.configService
        .get<string>('CHIRPSTACK_MQTT_RECONNECT_PERIOD_MS')
        ?.trim() || '5000',
      10,
    );
    return isNaN(val) || val < 0 ? 5000 : val;
  }

  /**
   * Connect to the MQTT broker and subscribe to the configured topic.
   */
  connectMqtt(brokerUrl: string) {
    if (this.client && this.client.connected) {
      this.logger.warn('MQTT client is already connected.');
      return;
    }

    const isTls =
      brokerUrl.startsWith('mqtts://') ||
      brokerUrl.startsWith('ssl://') ||
      brokerUrl.startsWith('wss://');

    if (!isTls) {
      this.logger.warn(
        `INSECURE MQTT CONNECTION: Broker URL "${brokerUrl}" uses plaintext TCP instead of TLS (mqtts://). Telemetry and credentials are exposed to eavesdropping and manipulation.`,
      );
    }

    const username = this.configService
      .get<string>('CHIRPSTACK_MQTT_USERNAME')
      ?.trim();
    const password = this.configService
      .get<string>('CHIRPSTACK_MQTT_PASSWORD')
      ?.trim();

    if (!username || !password) {
      this.logger.warn(
        'ChirpStack MQTT credentials are not set. Ensure deployment-provided secrets are supplied.',
      );
    }

    const topic = this.getTopic();
    const qos = this.getQos();
    const clientId = this.getClientId();
    const cleanSession = this.isCleanSession();
    const sessionExpiryInterval = this.getSessionExpiryInterval();
    const reconnectPeriod = this.getReconnectPeriod();
    const rejectUnauthorized =
      this.configService
        .get<string>('CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED')
        ?.trim()
        .toLowerCase() !== 'false';

    this.logger.log(
      `Connecting to ChirpStack MQTT broker: ${brokerUrl} (clientId: "${clientId}", clean: ${cleanSession}, TLS: ${isTls})...`,
    );
    this.isConnecting = true;

    try {
      const options: mqtt.IClientOptions = {
        clientId,
        clean: cleanSession,
        reconnectPeriod,
        connectTimeout: 10000,
        keepalive: 30,
        rejectUnauthorized,
        // customHandleAcks replaces the standard 'message' event for QoS 1/2 messages.
        // MQTT.js calls this handler with a `cb` that sends PUBACK when invoked.
        // We defer cb() until handleChirpstackEvent() settles so the broker only
        // marks the message acknowledged after durable processing — not before.
        customHandleAcks: (
          receivedTopic: string,
          payloadBuffer: Buffer,
          _packet: mqtt.IPublishPacket,
          cb: (error: Error | number, code?: number) => void,
        ) => {
          this.handleIncomingMessage(receivedTopic, payloadBuffer)
            .catch((err: unknown) => {
              const msg = err instanceof Error ? err.message : String(err);
              this.logger.error(
                `Unhandled error processing MQTT message on topic "${receivedTopic}": ${msg}`,
              );
            })
            .finally(() => {
              // Acknowledge only after processing completes (success or failure).
              // MQTT 3.1.1 has no NACK; we acknowledge to prevent infinite redelivery
              // loops, but the error is logged for alerting/dead-letter analysis.
              cb(null as unknown as Error);
            });
        },
        properties: {
          sessionExpiryInterval,
        },
      };

      if (username) {
        options.username = username;
      }
      if (password) {
        options.password = password;
      }

      this.client = mqtt.connect(brokerUrl, options);

      this.client.on('connect', (connack?: { sessionPresent?: boolean }) => {
        this.isConnecting = false;
        const sessionPresent = connack?.sessionPresent ?? false;
        this.logger.log(
          `Connected to ChirpStack MQTT broker (clientId: "${clientId}", clean: ${cleanSession}, sessionPresent: ${sessionPresent}). Subscribing to topic: "${topic}" (QoS: ${qos})`,
        );

        // customHandleAcks: true defers QoS 1 PUBACK until our handler calls done().
        // This ensures the broker only marks the message as acknowledged after it has
        // been durably processed, so unprocessed messages are redelivered on reconnect.
        this.client?.subscribe(
          topic,
          { qos, nl: false, rap: false, rh: 0 },
          (err, granted) => {
            if (err) {
              this.logger.error(
                `Failed to subscribe to MQTT topic "${topic}": ${err.message}`,
              );
            } else {
              this.logger.log(
                `Successfully subscribed to topic "${topic}". Granted: ${JSON.stringify(granted)}`,
              );
            }
          },
        );
      });

      this.client.on('reconnect', () => {
        this.logger.warn('Reconnecting to ChirpStack MQTT broker...');
      });

      this.client.on('close', () => {
        this.logger.warn('ChirpStack MQTT connection closed.');
      });

      this.client.on('offline', () => {
        this.logger.warn('ChirpStack MQTT client is currently offline.');
      });

      this.client.on('error', (err) => {
        this.logger.error(`ChirpStack MQTT error: ${err.message}`);
      });

      // QoS 1/2 messages are handled via customHandleAcks (see IClientOptions above).
      // QoS 0 messages still fire the standard 'message' event; handle them too.
      this.client.on('message', (receivedTopic, payloadBuffer) => {
        void this.handleIncomingMessage(receivedTopic, payloadBuffer);
      });
    } catch (err: unknown) {
      this.isConnecting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to initialize MQTT client: ${msg}`);
    }
  }

  /**
   * Handle an incoming MQTT message from ChirpStack.
   */
  async handleIncomingMessage(
    topic: string,
    payloadBuffer: Buffer,
  ): Promise<void> {
    try {
      const rawText = payloadBuffer.toString('utf-8');
      if (!rawText || !rawText.trim()) {
        this.logger.warn(`Received empty MQTT payload on topic: ${topic}`);
        return;
      }

      const payload = JSON.parse(rawText) as ChirpStackUplinkDto;
      const { eventType, devEui } = this.parseTopic(topic);

      // Safeguard: Ensure devEui is available if present in topic but omitted from payload
      if (devEui && !payload.devEui && !payload.deviceInfo?.devEui) {
        payload.devEui = devEui;
      }

      const extractedDevEui =
        devEui || payload.devEui || payload.deviceInfo?.devEui || 'unknown';

      this.logger.log(
        `[MQTT Ingest] Event: "${eventType}" | Topic: "${topic}" | DevEUI: "${extractedDevEui}"`,
      );

      // Pass directly to the unified IotService handler
      await this.iotService.handleChirpstackEvent(eventType, payload);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? err.stack : undefined;
      this.logger.error(
        `Failed to process MQTT message on topic "${topic}": ${msg}`,
        stack,
      );
    }
  }

  /**
   * Extract eventType, devEui, and applicationId from topic string.
   * ChirpStack v4 format: application/{application_id}/device/{dev_eui}/event/{event}
   * ChirpStack v3 format: application/{application_id}/device/{dev_eui}/rx
   */
  parseTopic(topic: string): ParsedTopicInfo {
    const parts = topic.split('/');
    let applicationId: string | undefined;
    let devEui: string | undefined;
    let eventType = 'up';

    const appIdx = parts.indexOf('application');
    if (appIdx !== -1 && parts[appIdx + 1]) {
      applicationId = parts[appIdx + 1];
    }

    const devIdx = parts.indexOf('device');
    if (devIdx !== -1 && parts[devIdx + 1]) {
      devEui = parts[devIdx + 1];
    }

    const eventIdx = parts.indexOf('event');
    if (eventIdx !== -1 && parts[eventIdx + 1]) {
      eventType = parts[eventIdx + 1].toLowerCase();
    } else {
      const lastPart = parts[parts.length - 1]?.toLowerCase();
      if (lastPart === 'rx') {
        eventType = 'up';
      } else if (
        ['up', 'join', 'status', 'ack', 'txack', 'location'].includes(lastPart)
      ) {
        eventType = lastPart;
      }
    }

    return { applicationId, devEui, eventType };
  }

  /**
   * Disconnect cleanly from the MQTT broker.
   * If connected and force is false, graceful disconnect informs the broker to maintain persistent session state.
   * If already offline or force is true, immediately cancels reconnect timers.
   */
  disconnect(force = false) {
    if (this.client) {
      this.logger.log('Disconnecting from ChirpStack MQTT broker...');
      const shouldForce = force || !this.client.connected;
      this.client.end(shouldForce);
      this.client = null;
      this.isConnecting = false;
    }
  }

  /**
   * Get current connection status.
   */
  getStatus(): {
    enabled: boolean;
    brokerUrl?: string;
    topic: string;
    clientId: string;
    clean: boolean;
    sessionExpiryInterval: number;
    isConnected: boolean;
    isConnecting: boolean;
  } {
    return {
      enabled: this.isMqttEnabled(),
      brokerUrl: this.getBrokerUrl(),
      topic: this.getTopic(),
      clientId: this.getClientId(),
      clean: this.isCleanSession(),
      sessionExpiryInterval: this.getSessionExpiryInterval(),
      isConnected: this.client?.connected || false,
      isConnecting: this.isConnecting,
    };
  }
}
