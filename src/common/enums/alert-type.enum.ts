export enum AlertType {
  BIN_WARNING = 'bin_warning',
  BIN_FULL = 'bin_full',
  BIN_OFFLINE = 'bin_offline',
  BATTERY_LOW = 'battery_low',
  SENSOR_FAULT = 'sensor_fault',
  DAMAGE_REPORTED = 'damage_reported',
}

export enum AlertSeverity {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
  CRITICAL = 'critical',
}

export function getDefaultSeverityForType(type: AlertType): AlertSeverity {
  switch (type) {
    case AlertType.BIN_FULL:
    case AlertType.BIN_OFFLINE:
      return AlertSeverity.HIGH;
    case AlertType.SENSOR_FAULT:
    case AlertType.DAMAGE_REPORTED:
      return AlertSeverity.CRITICAL;
    case AlertType.BIN_WARNING:
    case AlertType.BATTERY_LOW:
    default:
      return AlertSeverity.MEDIUM;
  }
}
