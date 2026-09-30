import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as mqtt from 'mqtt';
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
   * Connect to the MQTT broker and subscribe to the configured topic.
   */
  connectMqtt(brokerUrl: string) {
    if (this.client && this.client.connected) {
      this.logger.warn('MQTT client is already connected.');
      return;
    }

    const username = this.configService
      .get<string>('CHIRPSTACK_MQTT_USERNAME')
      ?.trim();
    const password = this.configService
      .get<string>('CHIRPSTACK_MQTT_PASSWORD')
      ?.trim();
    const topic = this.getTopic();
    const qos = this.getQos();

    this.logger.log(`Connecting to ChirpStack MQTT broker: ${brokerUrl}...`);
    this.isConnecting = true;

    try {
      const options: mqtt.IClientOptions = {
        reconnectPeriod: 5000,
        connectTimeout: 10000,
        keepalive: 30,
        clean: true,
      };

      if (username) {
        options.username = username;
      }
      if (password) {
        options.password = password;
      }

      this.client = mqtt.connect(brokerUrl, options);

      this.client.on('connect', () => {
        this.isConnecting = false;
        this.logger.log(
          `Connected to ChirpStack MQTT broker. Subscribing to topic: "${topic}" (QoS: ${qos})`,
        );

        this.client?.subscribe(topic, { qos }, (err, granted) => {
          if (err) {
            this.logger.error(
              `Failed to subscribe to MQTT topic "${topic}": ${err.message}`,
            );
          } else {
            this.logger.log(
              `Successfully subscribed to topic "${topic}". Granted: ${JSON.stringify(granted)}`,
            );
          }
        });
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
   */
  disconnect() {
    if (this.client) {
      this.logger.log('Disconnecting from ChirpStack MQTT broker...');
      this.client.end(true);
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
    isConnected: boolean;
    isConnecting: boolean;
  } {
    return {
      enabled: this.isMqttEnabled(),
      brokerUrl: this.getBrokerUrl(),
      topic: this.getTopic(),
      isConnected: this.client?.connected || false,
      isConnecting: this.isConnecting,
    };
  }
}
