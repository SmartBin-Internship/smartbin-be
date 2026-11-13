import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, ILike } from 'typeorm';
import { SmartBin } from '../bins/entities/bin.entity';
import { BinStatus, BinStatusEnum } from '../bins/entities/bin-status.entity';
import { SensorReading } from '../sensor-readings/entities/sensor-reading.entity';
import {
  Alert,
  AlertSeverity,
  AlertType,
  getDefaultSeverityForType,
} from '../alerts/entities/alert.entity';
import { Gateway } from '../gateways/entities/gateway.entity';
import { WebsocketService } from '../websocket/websocket.service';
import { AlertsService } from '../alerts/alerts.service';
import { ChirpStackUplinkDto } from './dto/chirpstack-uplink.dto';
import {
  extractMachineApiKey,
  validateChirpstackApiKey,
} from '../../common/guards/chirpstack-api-key.guard';

export interface ChirpStackProcessResult {
  status: 'success' | 'ignored' | 'acknowledged' | 'throttled';
  message: string;
  devEui?: string;
  event?: string;
  bin?: {
    id: string;
    name: string;
    deviceEui: string;
    fillLevelPct: number;
    batteryPct?: number | null;
    status: BinStatusEnum;
  };
  reason?: string;
  sensorReadingRecorded?: boolean;
}

@Injectable()
export class IotService {
  private readonly logger = new Logger(IotService.name);

  constructor(
    @InjectRepository(SmartBin)
    private readonly binRepository: Repository<SmartBin>,
    @InjectRepository(BinStatus)
    private readonly statusRepository: Repository<BinStatus>,
    @InjectRepository(SensorReading)
    private readonly readingRepository: Repository<SensorReading>,
    @InjectRepository(Alert)
    private readonly alertRepository: Repository<Alert>,
    @InjectRepository(Gateway)
    private readonly gatewayRepository: Repository<Gateway>,
    private readonly dataSource: DataSource,
    private readonly websocketService: WebsocketService,
    @Optional()
    private readonly alertsService?: AlertsService,
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  /**
   * Verify ChirpStack machine API key against configured keys (CHIRPSTACK_API_KEY or GATEWAY_API_KEY).
   * Fails closed if keys are not configured or provided key is invalid.
   */
  verifyApiKey(
    apiKeyOrHeaders?: string | Record<string, string | string[] | undefined>,
    authHeader?: string,
  ): void {
    let headers: Record<string, string | string[] | undefined>;
    if (typeof apiKeyOrHeaders === 'object' && apiKeyOrHeaders !== null) {
      headers = apiKeyOrHeaders;
    } else {
      headers = {
        'x-api-key': apiKeyOrHeaders,
        authorization: authHeader,
      };
    }
    const providedKey = extractMachineApiKey(headers);
    validateChirpstackApiKey(providedKey, this.configService);
  }

  /**
   * Main entry point for ChirpStack HTTP integration webhooks.
   * Handles uplink (telemetry), join, status, and other LoRaWAN events.
   */
  async handleChirpstackEvent(
    event: string,
    payload: ChirpStackUplinkDto,
  ): Promise<ChirpStackProcessResult> {
    const normalizedEvent = (event || 'up').toLowerCase().trim();

    if (normalizedEvent === 'up') {
      return this.processUplink(payload);
    } else if (normalizedEvent === 'join') {
      return this.processJoin(payload);
    } else if (normalizedEvent === 'status') {
      return this.processStatus(payload);
    }

    return {
      status: 'acknowledged',
      event: normalizedEvent,
      message: `Event "${normalizedEvent}" acknowledged.`,
    };
  }

  /**
   * Process a LoRaWAN uplink message from ChirpStack.
   */
  private async processUplink(
    payload: ChirpStackUplinkDto,
  ): Promise<ChirpStackProcessResult> {
    const devEui = this.extractDevEui(payload);
    if (!devEui) {
      this.logger.warn('ChirpStack uplink received without devEui in payload');
      return {
        status: 'ignored',
        reason: 'Missing devEui in payload',
        message: 'Ignored: No DevEUI found in payload.',
      };
    }

    // Find smart bin matching the devEui (case-insensitive)
    const bin = await this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .where('LOWER(bin.deviceEui) = LOWER(:devEui)', { devEui })
      .getOne();

    if (!bin) {
      this.logger.warn(
        `ChirpStack uplink received for unregistered devEui: "${devEui}"`,
      );
      return {
        status: 'ignored',
        devEui,
        reason: `Smart bin with device EUI "${devEui}" not found`,
        message: `Ignored: Device EUI "${devEui}" is not registered in the system.`,
      };
    }

    // Extract decoded metrics from object or payload data
    const obj: Record<string, unknown> =
      (payload.object as Record<string, unknown>) || {};
    const rawFill =
      obj.fillLevelPct ??
      obj.fill_level_pct ??
      obj.fillLevel ??
      obj.fill_level ??
      obj.fill ??
      obj.capacity ??
      obj.level;

    const rawBattery =
      obj.batteryPct ??
      obj.battery_pct ??
      obj.battery ??
      obj.batt ??
      obj.batteryLevel ??
      obj.voltagePct;

    // Pick the strongest receiver gateway for representative RSSI/SNR metrics
    const rx =
      Array.isArray(payload.rxInfo) && payload.rxInfo.length > 0
        ? payload.rxInfo.reduce((best, curr) => {
            const bestRssi = typeof best?.rssi === 'number' ? best.rssi : -999;
            const currRssi = typeof curr?.rssi === 'number' ? curr.rssi : -999;
            return currRssi > bestRssi ? curr : best;
          }, payload.rxInfo[0])
        : undefined;

    const rssi =
      typeof rx?.rssi === 'number'
        ? Math.max(-150, Math.min(0, Math.round(rx.rssi)))
        : typeof obj.rssi === 'number'
          ? Math.max(-150, Math.min(0, Math.round(obj.rssi)))
          : undefined;

    const snr =
      typeof rx?.snr === 'number'
        ? rx.snr
        : typeof obj.snr === 'number'
          ? obj.snr
          : undefined;

    // Extract fill and battery from firmware raw bytes (Byte 0 = Fill, Byte 1 = Battery)
    // or fallback to pre-decoded object fields
    let parsedFill: number | undefined;
    let parsedBattery: number | undefined;

    if (payload.data) {
      const decoded = this.decodeBase64Payload(payload.data);
      if (decoded.fillLevel !== undefined) {
        parsedFill = decoded.fillLevel;
      }
      if (decoded.battery !== undefined) {
        parsedBattery = decoded.battery;
      }
    }

    if (
      parsedFill === undefined &&
      rawFill != null &&
      !isNaN(Number(rawFill))
    ) {
      parsedFill = Number(rawFill);
    }

    if (
      parsedBattery === undefined &&
      rawBattery != null &&
      !isNaN(Number(rawBattery))
    ) {
      parsedBattery = Number(rawBattery);
    }

    const fill =
      parsedFill !== undefined
        ? Math.max(0, Math.min(100, Math.round(parsedFill)))
        : (bin.status?.fillLevelPct ?? 0);

    const battery =
      parsedBattery !== undefined
        ? Math.max(0, Math.min(100, Math.round(parsedBattery)))
        : (bin.status?.batteryPct ?? undefined);

    const now = new Date();
    const BATTERY_LOW_THRESHOLD = 15;
    const throttleSeconds = this.getReadingThrottleSeconds();
    const deltaBypassPct = this.getDeltaBypassPct();
    const deduplicationId =
      typeof payload.deduplicationId === 'string'
        ? payload.deduplicationId.trim() || null
        : null;

    let shouldRecordReading = false;
    let elapsedSeconds = Infinity;
    let fillDelta = Infinity;
    let newStatus: BinStatusEnum = BinStatusEnum.AVAILABLE;

    type LiveAlertEvent = {
      event: 'alert:created' | 'alert:updated';
      alert: {
        id?: string;
        binId: string;
        type: AlertType;
        severity?: string;
        message: string;
        isResolved: boolean;
        triggeredAt?: string;
        resolvedAt?: string | null;
      };
    };

    const liveAlerts: LiveAlertEvent[] = [];

    await this.dataSource.transaction(async (manager) => {
      // Helper for conflict-safe alert creation under concurrent uplinks
      const insertAlertConflictSafe = async (alertData: {
        binId: string;
        type: AlertType;
        severity?: AlertSeverity;
        message: string;
        isResolved: boolean;
        triggeredAt: Date;
        resolvedAt?: Date;
      }): Promise<string | undefined> => {
        if (typeof manager.createQueryBuilder === 'function') {
          try {
            const qb = manager.createQueryBuilder();
            if (typeof qb?.insert === 'function') {
              const res = await qb
                .insert()
                .into(Alert)
                .values(alertData)
                .orIgnore()
                .execute();
              return res?.identifiers?.[0]?.id as string | undefined;
            }
          } catch {
            // Fall through to manager.insert
          }
        }

        if (typeof manager.insert === 'function') {
          try {
            const res = await manager.insert(Alert, alertData);
            return res?.identifiers?.[0]?.id as string | undefined;
          } catch (err: unknown) {
            const dbErr = err as { code?: string };
            if (dbErr?.code === '23505') {
              return undefined;
            }
            throw err;
          }
        }

        return undefined;
      };

      // 1. Acquire per-bin lock and load current live bin status to serialize concurrent deliveries for the same bin
      let binStatus = await manager.findOne(BinStatus, {
        where: { binId: bin.id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!binStatus) {
        // Fallback lock on SmartBin if BinStatus record does not exist yet
        await manager.findOne(SmartBin, {
          where: { id: bin.id },
          lock: { mode: 'pessimistic_write' },
        });
      }

      // Determine new status under lock
      const previousStatus = binStatus?.status ?? bin.status?.status;
      if (previousStatus === BinStatusEnum.MAINTENANCE) {
        newStatus = BinStatusEnum.MAINTENANCE;
      } else if (fill >= bin.criticalThreshold) {
        newStatus = BinStatusEnum.FULL;
      } else if (fill >= bin.warningThreshold) {
        newStatus = BinStatusEnum.WARNING;
      } else {
        newStatus = BinStatusEnum.AVAILABLE;
      }

      // 2. Evaluate Sensor Reading Ingestion Throttling and deduplication under per-bin lock
      let isDuplicateUplink = false;
      if (deduplicationId) {
        const existingReadingWithDedup = await manager.findOne(SensorReading, {
          where: { deduplicationId },
        });
        if (existingReadingWithDedup) {
          isDuplicateUplink = true;
          this.logger.debug(
            `ChirpStack uplink with deduplicationId "${deduplicationId}" already recorded for bin "${bin.name}". Skipping duplicate sensor reading.`,
          );
        }
      }

      // Re-evaluate throttle under per-bin lock against current database state
      const lastReading = await manager.findOne(SensorReading, {
        where: { binId: bin.id },
        order: { recordedAt: 'DESC' },
      });

      const lastRecordedAt =
        lastReading?.recordedAt ??
        binStatus?.recordedAt ??
        bin.status?.recordedAt;
      elapsedSeconds = lastRecordedAt
        ? (now.getTime() - new Date(lastRecordedAt).getTime()) / 1000
        : Infinity;

      const lastRecordedFill =
        lastReading?.fillLevelPct != null
          ? Number(lastReading.fillLevelPct)
          : binStatus?.fillLevelPct != null
            ? Number(binStatus.fillLevelPct)
            : bin.status?.fillLevelPct != null
              ? Number(bin.status.fillLevelPct)
              : undefined;

      fillDelta =
        lastRecordedFill !== undefined
          ? Math.abs(fill - lastRecordedFill)
          : Infinity;

      const isDeltaBypassed = deltaBypassPct > 0 && fillDelta >= deltaBypassPct;

      shouldRecordReading =
        !isDuplicateUplink &&
        (!lastRecordedAt ||
          elapsedSeconds >= throttleSeconds ||
          isDeltaBypassed);

      // 3. Record reading history (catch every 5 minutes per request, or immediately if delta bypass is triggered)
      if (shouldRecordReading) {
        try {
          await manager.insert(SensorReading, {
            binId: bin.id,
            fillLevelPct: fill,
            batteryPct: battery,
            rssi: rssi ?? null,
            snr: snr ?? null,
            rawPayload: JSON.stringify(payload),
            recordedAt: now,
            deduplicationId: deduplicationId ?? undefined,
          });
        } catch (err: unknown) {
          const dbErr = err as { code?: string };
          if (dbErr?.code === '23505') {
            this.logger.warn(
              `Duplicate sensor reading suppressed via unique constraint (deduplicationId: "${deduplicationId}") for bin "${bin.name}"`,
            );
            shouldRecordReading = false;
          } else {
            throw err;
          }
        }
      } else {
        this.logger.debug(
          `Sensor reading throttled for bin "${bin.name}" (${devEui}). Last reading was recorded ${Math.round(elapsedSeconds)}s ago (throttle window is ${throttleSeconds}s, fill delta is ${Math.round(fillDelta)}% < ${deltaBypassPct}%). Live status and alerts updated.`,
        );
      }

      // 4. Upsert BinStatus
      if (!binStatus) {
        binStatus = manager.create(BinStatus, {
          binId: bin.id,
          fillLevelPct: fill,
          status: newStatus,
          recordedAt: now,
          ...(battery !== undefined && { batteryPct: battery }),
          ...(rssi !== undefined && { rssi }),
          ...(snr !== undefined && { snr }),
        });
      } else {
        binStatus.fillLevelPct = fill;
        binStatus.status = newStatus;
        binStatus.recordedAt = now;
        if (battery !== undefined) binStatus.batteryPct = battery;
        if (rssi !== undefined) binStatus.rssi = rssi;
        if (snr !== undefined) binStatus.snr = snr;
      }
      await manager.save(binStatus);

      // 2b. Update Bin GPS if present in uplink payload
      const rawLat = obj.latitude ?? obj.lat;
      const rawLng = obj.longitude ?? obj.lng ?? obj.lon;
      if (
        rawLat != null &&
        rawLng != null &&
        !isNaN(Number(rawLat)) &&
        !isNaN(Number(rawLng))
      ) {
        const parsedLat = Number(rawLat);
        const parsedLng = Number(rawLng);
        if (
          bin.latitude == null ||
          bin.longitude == null ||
          Math.abs(Number(bin.latitude) - parsedLat) > 0.000001 ||
          Math.abs(Number(bin.longitude) - parsedLng) > 0.000001
        ) {
          bin.latitude = parsedLat;
          bin.longitude = parsedLng;
          await manager.save(bin);
        }
      }

      // 3. Handle Capacity Alerts based on measured fill level threshold
      if (newStatus !== BinStatusEnum.MAINTENANCE) {
        if (fill >= bin.criticalThreshold) {
          // Auto-resolve prior capacity warning alerts (keep inactivity alerts independent)
          const priorWarningAlerts = await manager
            .createQueryBuilder(Alert, 'a')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :warnType', {
              warnType: AlertType.BIN_WARNING,
            })
            .andWhere('a.message NOT LIKE :delayMsg', {
              delayMsg: '%not sent data%',
            })
            .andWhere('a.isResolved = false')
            .getMany();

          for (const warnAlert of priorWarningAlerts) {
            warnAlert.isResolved = true;
            warnAlert.resolvedAt = now;
            warnAlert.resolutionNotes = `Superseded: bin reached critical capacity (${fill}%).`;
            await manager.save(warnAlert);
            liveAlerts.push({
              event: 'alert:updated',
              alert: {
                id: warnAlert.id,
                binId: bin.id,
                type: warnAlert.type,
                severity: warnAlert.severity,
                message: warnAlert.message,
                isResolved: true,
                resolvedAt: now.toISOString(),
              },
            });
          }

          // Check if an unresolved capacity BIN_FULL alert already exists
          const existingAlert = await manager
            .createQueryBuilder(Alert, 'a')
            .select('a.id')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :type', { type: AlertType.BIN_FULL })
            .andWhere('a.isResolved = false')
            .getOne();

          if (!existingAlert) {
            const alertType = AlertType.BIN_FULL;
            const message = `Bin "${bin.name}" is FULL (${fill}%)`;
            const alertId = await insertAlertConflictSafe({
              binId: bin.id,
              type: alertType,
              severity: getDefaultSeverityForType(alertType),
              message,
              isResolved: false,
              triggeredAt: now,
            });
            if (alertId) {
              liveAlerts.push({
                event: 'alert:created',
                alert: {
                  id: alertId,
                  binId: bin.id,
                  type: alertType,
                  severity: getDefaultSeverityForType(alertType),
                  message,
                  isResolved: false,
                  triggeredAt: now.toISOString(),
                },
              });
            }
          }
        } else if (fill >= bin.warningThreshold) {
          // Auto-resolve prior capacity full alerts if fill dropped from full to warning
          const priorFullAlerts = await manager
            .createQueryBuilder(Alert, 'a')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :fullType', {
              fullType: AlertType.BIN_FULL,
            })
            .andWhere('a.isResolved = false')
            .getMany();

          for (const fullAlert of priorFullAlerts) {
            fullAlert.isResolved = true;
            fullAlert.resolvedAt = now;
            fullAlert.resolutionNotes = `Auto-resolved: bin fill level dropped from full to warning (${fill}%).`;
            await manager.save(fullAlert);
            liveAlerts.push({
              event: 'alert:updated',
              alert: {
                id: fullAlert.id,
                binId: bin.id,
                type: fullAlert.type,
                severity: fullAlert.severity,
                message: fullAlert.message,
                isResolved: true,
                resolvedAt: now.toISOString(),
              },
            });
          }

          // Check if an unresolved capacity BIN_WARNING alert already exists (excluding inactivity delay warnings)
          const existingAlert = await manager
            .createQueryBuilder(Alert, 'a')
            .select('a.id')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :type', { type: AlertType.BIN_WARNING })
            .andWhere('a.message NOT LIKE :delayMsg', {
              delayMsg: '%not sent data%',
            })
            .andWhere('a.isResolved = false')
            .getOne();

          if (!existingAlert) {
            const alertType = AlertType.BIN_WARNING;
            const message = `Bin "${bin.name}" is in WARNING state (${fill}%)`;
            const alertId = await insertAlertConflictSafe({
              binId: bin.id,
              type: alertType,
              severity: getDefaultSeverityForType(alertType),
              message,
              isResolved: false,
              triggeredAt: now,
            });
            if (alertId) {
              liveAlerts.push({
                event: 'alert:created',
                alert: {
                  id: alertId,
                  binId: bin.id,
                  type: alertType,
                  severity: getDefaultSeverityForType(alertType),
                  message,
                  isResolved: false,
                  triggeredAt: now.toISOString(),
                },
              });
            }
          }
        } else {
          // fill < bin.warningThreshold: auto-resolve open capacity alerts (excluding inactivity delay warnings)
          const openCapacityAlerts = await manager
            .createQueryBuilder(Alert, 'a')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type IN (:...capacityTypes)', {
              capacityTypes: [AlertType.BIN_WARNING, AlertType.BIN_FULL],
            })
            .andWhere('a.message NOT LIKE :delayMsg', {
              delayMsg: '%not sent data%',
            })
            .andWhere('a.isResolved = false')
            .getMany();

          for (const alertToResolve of openCapacityAlerts) {
            alertToResolve.isResolved = true;
            alertToResolve.resolvedAt = now;
            alertToResolve.resolutionNotes = `Auto-resolved: bin fill level returned to normal (${fill}%).`;
            await manager.save(alertToResolve);
            liveAlerts.push({
              event: 'alert:updated',
              alert: {
                id: alertToResolve.id,
                binId: bin.id,
                type: alertToResolve.type,
                severity: alertToResolve.severity,
                message: alertToResolve.message,
                isResolved: true,
                resolvedAt: now.toISOString(),
              },
            });
          }
        }
      }

      // 4. Handle Battery Alerts
      if (battery !== undefined) {
        if (battery <= BATTERY_LOW_THRESHOLD) {
          const existingBatteryAlert = await manager
            .createQueryBuilder(Alert, 'a')
            .select('a.id')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :type', { type: AlertType.BATTERY_LOW })
            .andWhere('a.isResolved = false')
            .getOne();

          if (!existingBatteryAlert) {
            const message = `Bin "${bin.name}" battery is low (${battery}%)`;
            const alertId = await insertAlertConflictSafe({
              binId: bin.id,
              type: AlertType.BATTERY_LOW,
              severity: getDefaultSeverityForType(AlertType.BATTERY_LOW),
              message,
              isResolved: false,
              triggeredAt: now,
            });
            if (alertId) {
              liveAlerts.push({
                event: 'alert:created',
                alert: {
                  id: alertId,
                  binId: bin.id,
                  type: AlertType.BATTERY_LOW,
                  severity: getDefaultSeverityForType(AlertType.BATTERY_LOW),
                  message,
                  isResolved: false,
                  triggeredAt: now.toISOString(),
                },
              });
            }
          }
        } else {
          const openBatteryAlerts = await manager
            .createQueryBuilder(Alert, 'a')
            .where('a.binId = :binId', { binId: bin.id })
            .andWhere('a.type = :type', { type: AlertType.BATTERY_LOW })
            .andWhere('a.isResolved = false')
            .getMany();

          for (const batteryAlert of openBatteryAlerts) {
            batteryAlert.isResolved = true;
            batteryAlert.resolvedAt = now;
            batteryAlert.resolutionNotes = `Auto-resolved: battery recovered to ${battery}%.`;
            await manager.save(batteryAlert);
            liveAlerts.push({
              event: 'alert:updated',
              alert: {
                id: batteryAlert.id,
                binId: bin.id,
                type: batteryAlert.type,
                severity: batteryAlert.severity,
                message: batteryAlert.message,
                isResolved: true,
                resolvedAt: now.toISOString(),
              },
            });
          }
        }
      }

      // 4b. Auto-resolve BIN_OFFLINE alerts (bin reported sensor reading, hence it is back online)
      const openOfflineAlerts = await manager
        .createQueryBuilder(Alert, 'a')
        .where('a.binId = :binId', { binId: bin.id })
        .andWhere('a.type = :type', { type: AlertType.BIN_OFFLINE })
        .andWhere('a.isResolved = false')
        .getMany();

      for (const offlineAlert of openOfflineAlerts) {
        offlineAlert.isResolved = true;
        offlineAlert.resolvedAt = now;
        offlineAlert.resolutionNotes =
          'Auto-resolved: bin reported sensor reading and is back online.';
        await manager.save(offlineAlert);
        liveAlerts.push({
          event: 'alert:updated',
          alert: {
            id: offlineAlert.id,
            binId: bin.id,
            type: offlineAlert.type,
            severity: offlineAlert.severity,
            message: offlineAlert.message,
            isResolved: true,
            resolvedAt: now.toISOString(),
          },
        });
      }

      // 4c. Auto-resolve inactivity BIN_WARNING alerts (bin reported sensor reading)
      const openInactivityWarningAlerts = await manager
        .createQueryBuilder(Alert, 'a')
        .where('a.binId = :binId', { binId: bin.id })
        .andWhere('a.type = :type', { type: AlertType.BIN_WARNING })
        .andWhere('a.message LIKE :msg', { msg: '%not sent data%' })
        .andWhere('a.isResolved = false')
        .getMany();

      for (const warnAlert of openInactivityWarningAlerts) {
        warnAlert.isResolved = true;
        warnAlert.resolvedAt = now;
        warnAlert.resolutionNotes =
          'Auto-resolved: bin reported sensor reading and resumed communication.';
        await manager.save(warnAlert);
        liveAlerts.push({
          event: 'alert:updated',
          alert: {
            id: warnAlert.id,
            binId: bin.id,
            type: warnAlert.type,
            severity: warnAlert.severity,
            message: warnAlert.message,
            isResolved: true,
            resolvedAt: now.toISOString(),
          },
        });
      }

      // 5. Update Gateway lastSeenAt (and GPS if available in rxInfo) for all receiving gateways
      if (Array.isArray(payload.rxInfo) && payload.rxInfo.length > 0) {
        const seenGwEuis = new Set<string>();
        for (const rxItem of payload.rxInfo) {
          if (!rxItem?.gatewayId) continue;
          const gwEui =
            typeof rxItem.gatewayId === 'string'
              ? rxItem.gatewayId.trim()
              : String(rxItem.gatewayId || '').trim();
          const lowerEui = gwEui.toLowerCase();
          if (seenGwEuis.has(lowerEui)) continue;
          seenGwEuis.add(lowerEui);

          const existingGw = await manager.findOne(Gateway, {
            where: { eui: ILike(gwEui) },
          });

          const wasOnline = existingGw ? existingGw.isOnline : false;

          const updateSet: {
            lastSeenAt: Date;
            isOnline: boolean;
            latitude?: number;
            longitude?: number;
          } = { lastSeenAt: now, isOnline: true };
          const rxLoc = rxItem.location;
          if (
            rxLoc &&
            rxLoc.latitude != null &&
            rxLoc.longitude != null &&
            !isNaN(Number(rxLoc.latitude)) &&
            !isNaN(Number(rxLoc.longitude))
          ) {
            updateSet.latitude = Number(rxLoc.latitude);
            updateSet.longitude = Number(rxLoc.longitude);
          }

          await manager
            .createQueryBuilder(Gateway, 'gw')
            .update()
            .set(updateSet)
            .where('LOWER(eui) = LOWER(:gwEui)', {
              gwEui,
            })
            .execute();

          if (existingGw && !wasOnline && this.alertsService) {
            existingGw.isOnline = true;
            existingGw.lastSeenAt = now;
            await this.alertsService.handleGatewayStatusChange(
              existingGw,
              true,
            );
          }
        }
      }
    });

    // 6. Broadcast Real-time WebSocket Updates
    const updatedPayload = {
      binId: bin.id,
      fillLevelPct: fill,
      batteryPct: battery ?? null,
      status: newStatus,
      recordedAt: now.toISOString(),
      district: bin.district,
      latitude: bin.latitude != null ? Number(bin.latitude) : null,
      longitude: bin.longitude != null ? Number(bin.longitude) : null,
    };

    if (bin.ownerId) {
      this.websocketService.emitToOwner(
        bin.ownerId,
        'bin:updated',
        updatedPayload,
      );
      for (const item of liveAlerts) {
        this.websocketService.emitToOwner(bin.ownerId, item.event, item.alert);
      }
    }

    this.websocketService.emitToSuperAdmins('bin:updated', updatedPayload);
    if (bin.district) {
      this.websocketService.emitToDistrict(
        bin.district,
        'bin:updated',
        updatedPayload,
      );
    }

    for (const item of liveAlerts) {
      this.websocketService.emitToSuperAdmins(item.event, item.alert);
      if (bin.district) {
        this.websocketService.emitToDistrict(
          bin.district,
          item.event,
          item.alert,
        );
      }
    }

    this.logger.log(
      `Processed uplink for bin "${bin.name}" (${devEui}): fill=${fill}%, status=${newStatus}${shouldRecordReading ? ' [sensor reading caught]' : ' [sensor reading throttled: < 5m]'}`,
    );

    return {
      status: 'success',
      message: shouldRecordReading
        ? 'Uplink processed and sensor reading recorded successfully'
        : `Uplink processed and live status updated (sensor reading throttled: last recorded ${Math.round(elapsedSeconds)}s ago, minimum interval is ${throttleSeconds}s)`,
      sensorReadingRecorded: shouldRecordReading,
      devEui,
      bin: {
        id: bin.id,
        name: bin.name,
        deviceEui: bin.deviceEui,
        fillLevelPct: fill,
        batteryPct: battery ?? null,
        status: newStatus,
      },
    };
  }

  /**
   * Process a device join notification from ChirpStack.
   */
  private async processJoin(
    payload: ChirpStackUplinkDto,
  ): Promise<ChirpStackProcessResult> {
    const devEui = this.extractDevEui(payload);
    if (!devEui) {
      return {
        status: 'ignored',
        reason: 'Missing devEui in payload',
        message: 'Ignored: No DevEUI found in join payload.',
      };
    }

    const bin = await this.binRepository
      .createQueryBuilder('bin')
      .leftJoinAndSelect('bin.status', 'status')
      .where('LOWER(bin.deviceEui) = LOWER(:devEui)', { devEui })
      .getOne();

    if (!bin) {
      return {
        status: 'ignored',
        devEui,
        reason: `Smart bin with device EUI "${devEui}" not found`,
        message: `Ignored: Device EUI "${devEui}" is not registered in the system.`,
      };
    }

    // If the bin was offline, a successful join means it is now reachable
    if (bin.status && bin.status.status === BinStatusEnum.OFFLINE) {
      bin.status.status = BinStatusEnum.AVAILABLE;
      bin.status.recordedAt = new Date();
      await this.statusRepository.save(bin.status);

      const updatedPayload = {
        binId: bin.id,
        fillLevelPct: bin.status.fillLevelPct,
        batteryPct: bin.status.batteryPct ?? null,
        status: BinStatusEnum.AVAILABLE,
        recordedAt: bin.status.recordedAt.toISOString(),
        district: bin.district,
      };

      this.websocketService.emitToSuperAdmins('bin:updated', updatedPayload);
      if (bin.district) {
        this.websocketService.emitToDistrict(
          bin.district,
          'bin:updated',
          updatedPayload,
        );
      }
    }

    this.logger.log(`Device joined network: bin "${bin.name}" (${devEui})`);
    return {
      status: 'success',
      event: 'join',
      devEui,
      message: `Device "${bin.name}" (${devEui}) joined the network.`,
    };
  }

  /**
   * Process a device status notification (e.g. LoRaWAN DevStatusReq battery level).
   */
  private processStatus(payload: ChirpStackUplinkDto): ChirpStackProcessResult {
    const devEui = this.extractDevEui(payload);
    if (!devEui) {
      return {
        status: 'ignored',
        message: 'No DevEUI in status payload',
      };
    }

    return {
      status: 'acknowledged',
      event: 'status',
      devEui,
      message: `Status notification acknowledged for devEui: ${devEui}`,
    };
  }

  /**
   * Helper to extract devEui from various ChirpStack JSON shapes.
   */
  private extractDevEui(payload: ChirpStackUplinkDto): string {
    const raw =
      payload.deviceInfo?.devEui || payload.devEui || payload.devEUI || '';
    const eui = typeof raw === 'string' ? raw : String(raw || '');
    return eui.trim();
  }

  /**
   * Fallback decoder for base64 encoded byte payloads if object is absent.
   */
  private decodeBase64Payload(base64Data: string): {
    fillLevel?: number;
    battery?: number;
  } {
    try {
      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.length === 0) return {};

      // Standard convention: byte 0 is fill level (0-100), byte 1 is battery (0-100)
      const fillLevel =
        buffer[0] >= 0 && buffer[0] <= 100 ? buffer[0] : undefined;
      const battery =
        buffer.length > 1 && buffer[1] >= 0 && buffer[1] <= 100
          ? buffer[1]
          : undefined;

      return { fillLevel, battery };
    } catch {
      return {};
    }
  }

  getReadingThrottleSeconds(): number {
    const raw =
      this.configService?.get<string | number>(
        'IOT_READING_THROTTLE_SECONDS',
      ) ?? process.env.IOT_READING_THROTTLE_SECONDS;
    if (raw !== undefined && raw !== null && raw !== '') {
      const parsed = Number(raw);
      if (!isNaN(parsed) && parsed >= 0) return parsed;
    }
    return 300; // 5 minutes default
  }

  getDeltaBypassPct(): number {
    const raw =
      this.configService?.get<string | number>(
        'IOT_READING_DELTA_BYPASS_PCT',
      ) ?? process.env.IOT_READING_DELTA_BYPASS_PCT;
    if (raw !== undefined && raw !== null && raw !== '') {
      const parsed = Number(raw);
      if (!isNaN(parsed) && parsed >= 0) return parsed;
    }
    return 10; // 10% delta threshold default
  }

  private async updateGatewayLastSeen(
    gatewayId: string,
    now: Date,
    rxLoc?: { latitude?: number; longitude?: number },
  ): Promise<void> {
    try {
      const gwEui =
        typeof gatewayId === 'string'
          ? gatewayId.trim()
          : String(gatewayId || '').trim();
      const existingGw = await this.gatewayRepository.findOne({
        where: { eui: ILike(gwEui) },
      });

      if (!existingGw) return;

      const wasOnline = existingGw.isOnline;
      const updateSet: {
        lastSeenAt: Date;
        isOnline: boolean;
        latitude?: number;
        longitude?: number;
      } = { lastSeenAt: now, isOnline: true };

      if (
        rxLoc &&
        rxLoc.latitude != null &&
        rxLoc.longitude != null &&
        !isNaN(Number(rxLoc.latitude)) &&
        !isNaN(Number(rxLoc.longitude))
      ) {
        updateSet.latitude = Number(rxLoc.latitude);
        updateSet.longitude = Number(rxLoc.longitude);
      }

      await this.gatewayRepository
        .createQueryBuilder('gw')
        .update()
        .set(updateSet)
        .where('LOWER(eui) = LOWER(:gwEui)', { gwEui })
        .execute();

      if (!wasOnline && this.alertsService) {
        existingGw.isOnline = true;
        existingGw.lastSeenAt = now;
        await this.alertsService.handleGatewayStatusChange(existingGw, true);
      }
    } catch (err: unknown) {
      this.logger.warn(
        `Failed to update gateway lastSeen on throttled uplink: ${String(err)}`,
      );
    }
  }
}
