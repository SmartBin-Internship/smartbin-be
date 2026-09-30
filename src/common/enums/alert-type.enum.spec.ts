import {
  AlertType,
  AlertSeverity,
  getDefaultSeverityForType,
} from './alert-type.enum';

describe('getDefaultSeverityForType', () => {
  it.each([
    [AlertType.BIN_FULL, AlertSeverity.HIGH],
    [AlertType.BIN_OFFLINE, AlertSeverity.HIGH],
    [AlertType.SENSOR_FAULT, AlertSeverity.CRITICAL],
    [AlertType.DAMAGE_REPORTED, AlertSeverity.CRITICAL],
    [AlertType.BIN_WARNING, AlertSeverity.MEDIUM],
    [AlertType.BIN_COLLECTED, AlertSeverity.LOW],
    [AlertType.GATEWAY_OFFLINE, AlertSeverity.HIGH],
    [AlertType.GATEWAY_ONLINE, AlertSeverity.LOW],
    [AlertType.MAINTENANCE_REQUESTED, AlertSeverity.HIGH],
    [AlertType.MAINTENANCE_UPDATED, AlertSeverity.MEDIUM],
  ])('maps %s to %s', (type, expected) => {
    expect(getDefaultSeverityForType(type)).toBe(expected);
  });

  it('falls back to MEDIUM for an unknown type', () => {
    expect(getDefaultSeverityForType('something-else' as AlertType)).toBe(
      AlertSeverity.MEDIUM,
    );
  });
});
