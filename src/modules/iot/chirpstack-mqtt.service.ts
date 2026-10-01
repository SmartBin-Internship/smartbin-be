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

    // Fail startup immediately if an unsupported protocol version is configured
    this.getProtocolVersion();

    this.connectMqtt(brokerUrl);
  }

  onModuleDestroy() {
    this.disconnect();
  }

  private isMqttEnabled(): boolean {
    const val = this.configService.get<string>('CHIRPSTACK_MQTT_ENABLED');
    return val?.trim().toLowerCase() === 'true';
  }

  /**
   * Whether the operator has explicitly opted into anonymous (unauthenticated) MQTT connections.
   * Must be set to 'true' intentionally; any other value is treated as false.
   */
  private isAnonymousAllowed(): boolean {
    const val = this.configService.get<string>(
      'CHIRPSTACK_MQTT_ALLOW_ANONYMOUS',
    );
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
   * Configures a stable and durable client ID per replica.
   * Persistent sessions (clean: false) require the client ID to remain stable across
   * container, Pod, and process replacements for the same replica so the broker can
   * correlate the subscription and replay unacknowledged/queued QoS 1 uplinks.
   *
   * In containerized environments (Docker, Kubernetes Deployments), container IDs and
   * random Pod names change across restarts and rollouts. Deriving client IDs from
   * ephemeral hostnames causes broker-queued messages in persistent sessions to be orphaned.
   *
   * Resolution order:
   * 1. Configured CHIRPSTACK_MQTT_CLIENT_ID (with template expansion for ${STATEFULSET_ORDINAL},
   *    ${POD_ORDINAL}, ${ORDINAL}, ${INSTANCE_ID}, ${NODE_APP_INSTANCE}, ${HOSTNAME}).
   * 2. StatefulSet ordinal (STATEFULSET_ORDINAL, POD_ORDINAL, ORDINAL, REPLICA_INDEX).
   * 3. Durable deployment instance (INSTANCE_ID, NODE_APP_INSTANCE, pm_id).
   * 4. Kubernetes StatefulSet pod name (e.g. "smartbin-be-0", where the pod name is durable across recreations).
   * 5. Stable default fallback ("smartbin-backend-subscriber"), ensuring container replacements on a single replica
   *    reconnect with the exact same ID instead of deriving ephemeral Docker container IDs.
   */
  getClientId(): string {
    const configured = this.configService
      .get<string>('CHIRPSTACK_MQTT_CLIENT_ID')
      ?.trim();

    const ordinal =
      process.env.STATEFULSET_ORDINAL ||
      process.env.POD_ORDINAL ||
      process.env.ORDINAL ||
      process.env.REPLICA_INDEX;

    const instance =
      process.env.NODE_APP_INSTANCE ||
      process.env.INSTANCE_ID ||
      process.env.pm_id;

    const rawHostname = os.hostname() || 'smartbin-host';
    const hostname =
      rawHostname.replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 23) ||
      'smartbin-host';

    if (configured) {
      if (configured.includes('${PID}') || configured.includes('$PID')) {
        this.logger.warn(
          'Configured CHIRPSTACK_MQTT_CLIENT_ID contains ${PID}. Process IDs change across restarts, causing broker-queued messages in persistent sessions to be stranded.',
        );
      }
      if (
        configured.includes('${HOSTNAME}') ||
        configured.includes('$HOSTNAME')
      ) {
        this.logger.warn(
          'Configured CHIRPSTACK_MQTT_CLIENT_ID contains ${HOSTNAME}. In containerized deployments (Docker / Kubernetes Deployments), hostnames change across container recreation, stranding broker-queued messages. Prefer ${STATEFULSET_ORDINAL} or ${INSTANCE_ID}.',
        );
      }
      return configured
        .replace(/\${?STATEFULSET_ORDINAL}?/gi, ordinal || '0')
        .replace(/\${?POD_ORDINAL}?/gi, ordinal || '0')
        .replace(/\${?ORDINAL}?/gi, ordinal || '0')
        .replace(/\${?INSTANCE_ID}?/gi, instance || ordinal || '0')
        .replace(/\${?NODE_APP_INSTANCE}?/gi, instance || '0')
        .replace(/\${?HOSTNAME}?/gi, hostname)
        .replace(/\${?PID}?/gi, String(process.pid));
    }

    // Unset CHIRPSTACK_MQTT_CLIENT_ID: derive a durable per-replica identity.
    // 1. Check for durable StatefulSet ordinal or replica index
    if (ordinal && /^[a-zA-Z0-9_-]+$/.test(ordinal)) {
      return `smartbin-sub-${ordinal}`;
    }

    // 2. Check for durable deployment/cluster instance ID (e.g. PM2, ECS task index)
    if (instance && /^[a-zA-Z0-9_-]+$/.test(instance)) {
      return `smartbin-sub-${instance}`;
    }

    // 3. Check for Kubernetes StatefulSet pod name (e.g. "smartbin-be-0")
    // StatefulSet pod names are deterministic and durable across pod restarts/rollouts.
    const podName = process.env.POD_NAME?.trim();
    if (podName && /^[a-zA-Z0-9._-]+-\d+$/.test(podName)) {
      return `smartbin-sub-${podName}`;
    }

    // 4. Fallback to a stable default subscriber ID.
    // We intentionally DO NOT derive from ephemeral os.hostname() (Docker container ID)
    // or ephemeral Deployment pod names (smartbin-be-79f6bb788d-abcde) because those change
    // when a container or Pod is replaced, stranding broker-queued QoS 1 messages.
    this.logger.warn(
      'CHIRPSTACK_MQTT_CLIENT_ID is not configured and no durable replica ordinal (STATEFULSET_ORDINAL, INSTANCE_ID) was detected. ' +
        'Using default stable client ID "smartbin-backend-subscriber". ' +
        'For containerized multi-replica deployments with persistent sessions (clean: false), configure a stable per-replica client ID ' +
        '(e.g. CHIRPSTACK_MQTT_CLIENT_ID="smartbin-sub-${STATEFULSET_ORDINAL}") to ensure queued messages are preserved across container replacements.',
    );
    return 'smartbin-backend-subscriber';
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
   * MQTT protocol version (requires 5 for MQTT 5.0).
   * MQTT 5.0 is required for customHandleAcks to defer PUBACK until durable DB ingestion completes,
   * and for sessionExpiryInterval in CONNECT properties.
   * If an unsupported protocol version (e.g. 3 or 4) is configured, startup fails.
   */
  getProtocolVersion(): 5 {
    const rawVal = this.configService
      .get<string>('CHIRPSTACK_MQTT_PROTOCOL_VERSION')
      ?.trim();
    if (!rawVal) {
      return 5;
    }
    const val = parseInt(rawVal, 10);
    if (val !== 5) {
      throw new Error(
        `Unsupported MQTT protocol version "${rawVal}". MQTT v5 is required to guarantee deferred QoS acknowledgment and persistent session management.`,
      );
    }
    return 5;
  }

  /**
   * Maximum bounded retry attempts for failed incoming QoS 1 messages before rejecting PUBACK (default: 3).
   */
  getMaxRetries(): number {
    const val = parseInt(
      this.configService.get<string>('CHIRPSTACK_MQTT_MAX_RETRIES')?.trim() ||
        '3',
      10,
    );
    return isNaN(val) || val < 1 ? 3 : val;
  }

  /**
   * Initial retry delay in milliseconds for failed message handling (default: 200ms, or 10ms in test environment).
   */
  getRetryDelayMs(): number {
    const val = parseInt(
      this.configService
        .get<string>('CHIRPSTACK_MQTT_RETRY_DELAY_MS')
        ?.trim() || (process.env.NODE_ENV === 'test' ? '10' : '200'),
      10,
    );
    return isNaN(val) || val < 0 ? 0 : val;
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
      if (!this.isAnonymousAllowed()) {
        // Fail fast: do not connect to a broker without credentials unless the operator
        // has explicitly opted in to anonymous mode via CHIRPSTACK_MQTT_ALLOW_ANONYMOUS=true.
        // On a broker that permits anonymous clients, an unauthenticated connection would
        // accept forged payloads published under the wildcard topic, bypassing all auth.
        this.logger.error(
          'ChirpStack MQTT credentials (CHIRPSTACK_MQTT_USERNAME / CHIRPSTACK_MQTT_PASSWORD) are not set. ' +
            'Refusing to connect to avoid unauthenticated ingestion. ' +
            'To intentionally allow anonymous connections, set CHIRPSTACK_MQTT_ALLOW_ANONYMOUS=true.',
        );
        return;
      }
      this.logger.warn(
        'ChirpStack MQTT credentials are not set. CHIRPSTACK_MQTT_ALLOW_ANONYMOUS=true is set — ' +
          'connecting in anonymous mode. Ensure the broker restricts publish/subscribe access.',
      );
    }

    const topic = this.getTopic();
    const qos = this.getQos();
    const clientId = this.getClientId();
    const cleanSession = this.isCleanSession();
    const sessionExpiryInterval = this.getSessionExpiryInterval();
    const reconnectPeriod = this.getReconnectPeriod();
    const protocolVersion = this.getProtocolVersion();
    const rejectUnauthorized =
      this.configService
        .get<string>('CHIRPSTACK_MQTT_REJECT_UNAUTHORIZED')
        ?.trim()
        .toLowerCase() !== 'false';

    this.logger.log(
      `Connecting to ChirpStack MQTT broker: ${brokerUrl} (clientId: "${clientId}", clean: ${cleanSession}, TLS: ${isTls}, protocolVersion: ${protocolVersion})...`,
    );
    this.isConnecting = true;

    try {
      const options: mqtt.IClientOptions = {
        protocolVersion,
        clientId,
        clean: cleanSession,
        reconnectPeriod,
        connectTimeout: 10000,
        keepalive: 30,
        rejectUnauthorized,
        // customHandleAcks replaces the standard 'message' event for QoS 1/2 messages in MQTT 5.
        // MQTT.js calls this handler with a `cb` that sends PUBACK when invoked.
        // We defer cb() until handleIncomingMessageWithRetry() finishes DB ingestion so the broker only
        // marks the message acknowledged after durable persistence — not before.
        // If downstream ingestion fails, cb(err) is called so no successful PUBACK is sent.
        customHandleAcks: (
          receivedTopic: string,
          payloadBuffer: Buffer,
          _packet: mqtt.IPublishPacket,
          cb: (error: Error | number, code?: number) => void,
        ) => {
          void this.handleIncomingMessageWithRetry(
            receivedTopic,
            payloadBuffer,
            cb,
          );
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

        // Subscribing with QoS ensures the broker queues QoS 1 uplinks for persistent sessions.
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
      // Messages with QoS > 0 are ignored here to avoid duplicate processing when customHandleAcks acknowledges.
      this.client.on('message', (receivedTopic, payloadBuffer, packet) => {
        if (packet && packet.qos > 0) {
          return;
        }
        this.handleIncomingMessage(receivedTopic, payloadBuffer).catch(
          (err: unknown) => {
            const msg = err instanceof Error ? err.message : String(err);
            this.logger.error(
              `Error processing QoS 0 MQTT message on topic "${receivedTopic}": ${msg}`,
            );
          },
        );
      });
    } catch (err: unknown) {
      this.isConnecting = false;
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Failed to initialize MQTT client: ${msg}`);
    }
  }

  /**
   * Process a QoS 1/2 MQTT message with bounded retries before acknowledging.
   * On success: calls cb(null, 0) to send PUBACK (Reason Code 0: Success).
   * On error (exhausted retries): calls cb(lastError) to fail acknowledgment WITHOUT sending PUBACK,
   * then forces a client reconnect so the broker redelivers the unacknowledged message once
   * the downstream infrastructure (e.g. database) recovers — rather than leaving it stuck
   * indefinitely on a healthy long-lived TCP connection.
   */
  async handleIncomingMessageWithRetry(
    topic: string,
    payloadBuffer: Buffer,
    cb: (error: Error | number, code?: number) => void,
  ): Promise<void> {
    const maxRetries = this.getMaxRetries();
    const retryDelay = this.getRetryDelayMs();
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        await this.handleIncomingMessage(topic, payloadBuffer);
        // Telemetry successfully persisted: acknowledge to broker
        cb(null as unknown as Error, 0);
        return;
      } catch (err: unknown) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          const delay = retryDelay * attempt;
          this.logger.warn(
            `Transient failure processing MQTT message on topic "${topic}" (attempt ${attempt}/${maxRetries}): ${lastError.message}. Retrying in ${delay}ms...`,
          );
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    // All bounded retries exhausted: do NOT send terminal success PUBACK.
    // Propagating lastError prevents PUBACK transmission, leaving message unacknowledged on the broker.
    const exhaustedError =
      lastError ||
      new Error(
        `Failed to process MQTT message on topic "${topic}" after ${maxRetries} attempts`,
      );
    this.logger.error(
      `Failed to process MQTT message on topic "${topic}" after ${maxRetries} attempts: ${exhaustedError.message}. ` +
        'Forcing MQTT reconnect so broker redelivers the unacknowledged message after infrastructure recovery.',
    );
    cb(exhaustedError);

    // Force a reconnect: end the current connection so the MQTT client's built-in
    // reconnect logic re-establishes the session.  On a persistent session (clean: false)
    // the broker keeps the unacknowledged QoS 1 message in the unacked map and redelivers
    // it (with dup=true) as soon as the client reconnects and resubscribes — regardless
    // of how healthy the previous TCP connection was.
    if (this.client) {
      this.logger.warn(
        'Forcing MQTT client reconnect after retry exhaustion to trigger broker redelivery.',
      );
      this.client.reconnect();
    }
  }

  /**
   * Handle an incoming MQTT message from ChirpStack.
   * Throws on downstream/persistence failures (e.g. database error) so callers
   * can perform bounded retry and conditionally acknowledge.
   */
  async handleIncomingMessage(
    topic: string,
    payloadBuffer: Buffer,
  ): Promise<void> {
    const rawText = payloadBuffer.toString('utf-8');
    if (!rawText || !rawText.trim()) {
      this.logger.warn(`Received empty MQTT payload on topic: ${topic}`);
      return;
    }

    let payload: ChirpStackUplinkDto;
    try {
      const parsed: unknown = JSON.parse(rawText);

      // Guard: JSON.parse accepts null, arrays, strings, and numbers — none of which
      // are valid ChirpStack uplink objects.  Accessing properties on these values
      // throws at runtime and, because the error propagates through the retry wrapper,
      // the ACK is refused and the broker redelivers the same poison message forever.
      // Apply a terminal invalid-message policy: log and drop without rethrowing.
      if (
        parsed === null ||
        typeof parsed !== 'object' ||
        Array.isArray(parsed)
      ) {
        this.logger.error(
          `Received a valid JSON MQTT payload that is not a plain object on topic "${topic}" ` +
            `(got ${Array.isArray(parsed) ? 'array' : String(parsed)}). ` +
            `Dropping malformed message to prevent poison-message reconnect loop.`,
        );
        return;
      }

      payload = parsed;
    } catch (parseErr: unknown) {
      const msg =
        parseErr instanceof Error ? parseErr.message : String(parseErr);
      this.logger.error(
        `Failed to parse MQTT message payload as JSON on topic "${topic}": ${msg}. Dropping unparseable payload.`,
      );
      return;
    }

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

    // Pass directly to the unified IotService handler.
    // Propagate errors (e.g. DB transaction deadlock, connection error) so caller can retry/refuse ack.
    try {
      await this.iotService.handleChirpstackEvent(eventType, payload);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? err.stack : undefined;
      this.logger.error(
        `Failed to process MQTT message on topic "${topic}": ${msg}`,
        stack,
      );
      throw err;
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
    protocolVersion: number;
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
      protocolVersion: this.getProtocolVersion(),
      sessionExpiryInterval: this.getSessionExpiryInterval(),
      isConnected: this.client?.connected || false,
      isConnecting: this.isConnecting,
    };
  }
}
