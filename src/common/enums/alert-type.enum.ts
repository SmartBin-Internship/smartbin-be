export enum AlertType {
  BIN_WARNING = 'bin_warning',
  BIN_FULL = 'bin_full',
  BIN_OFFLINE = 'bin_offline',
  BATTERY_LOW = 'battery_low',
  SENSOR_FAULT = 'sensor_fault',
  DAMAGE_REPORTED = 'damage_reported',
  MAINTENANCE_REQUESTED = 'maintenance_requested',
  MAINTENANCE_UPDATED = 'maintenance_updated',
  BIN_COLLECTED = 'bin_collected',
  GATEWAY_OFFLINE = 'gateway_offline',
  GATEWAY_ONLINE = 'gateway_online',
}

export enum AlertSeverity {
  CRITICAL = 'critical',
  HIGH = 'high',
  MEDIUM = 'medium',
  LOW = 'low',
}

export function getDefaultSeverityForType(type: AlertType): AlertSeverity {
  switch (type) {
    // Original contract
    case AlertType.BIN_FULL:
      return AlertSeverity.HIGH;
    case AlertType.BIN_OFFLINE:
      return AlertSeverity.HIGH;
    case AlertType.GATEWAY_OFFLINE:
      return AlertSeverity.HIGH;
    case AlertType.SENSOR_FAULT:
      return AlertSeverity.CRITICAL;
    case AlertType.DAMAGE_REPORTED:
      return AlertSeverity.CRITICAL;
    case AlertType.BIN_WARNING:
      return AlertSeverity.MEDIUM;
    case AlertType.BATTERY_LOW:
      return AlertSeverity.MEDIUM;
    case AlertType.BIN_COLLECTED:
      return AlertSeverity.LOW;
    case AlertType.GATEWAY_ONLINE:
      return AlertSeverity.LOW;

    // Maintenance types
    case AlertType.MAINTENANCE_REQUESTED:
      return AlertSeverity.HIGH;
    case AlertType.MAINTENANCE_UPDATED:
      return AlertSeverity.MEDIUM;

    default:
      return AlertSeverity.MEDIUM;
  }
}
