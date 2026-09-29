import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS,
  DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS,
  getGatewayHeartbeatTimeoutMs,
} from './gateway-heartbeat.util';

describe('gateway-heartbeat.util', () => {
  const originalEnvSeconds = process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS;
  const originalEnvTimeout = process.env.GATEWAY_HEARTBEAT_TIMEOUT;

  beforeEach(() => {
    delete process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS;
    delete process.env.GATEWAY_HEARTBEAT_TIMEOUT;
  });

  afterAll(() => {
    if (originalEnvSeconds !== undefined) {
      process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = originalEnvSeconds;
    } else {
      delete process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS;
    }
    if (originalEnvTimeout !== undefined) {
      process.env.GATEWAY_HEARTBEAT_TIMEOUT = originalEnvTimeout;
    } else {
      delete process.env.GATEWAY_HEARTBEAT_TIMEOUT;
    }
  });

  it('should define unified default constants as 15 minutes (900s / 900,000ms)', () => {
    expect(DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_SECONDS).toBe(900);
    expect(DEFAULT_GATEWAY_HEARTBEAT_TIMEOUT_MS).toBe(900000);
  });

  it('should return default 15 minutes when neither configService nor env is provided', () => {
    expect(getGatewayHeartbeatTimeoutMs()).toBe(900000);
  });

  it('should prioritize GATEWAY_HEARTBEAT_TIMEOUT_SECONDS from ConfigService', () => {
    const mockConfig = {
      get: jest.fn((key: string) => {
        if (key === 'GATEWAY_HEARTBEAT_TIMEOUT_SECONDS') return 600;
        if (key === 'GATEWAY_HEARTBEAT_TIMEOUT') return 300;
        return undefined;
      }),
    } as unknown as ConfigService;

    expect(getGatewayHeartbeatTimeoutMs(mockConfig)).toBe(600000);
  });

  it('should fallback to GATEWAY_HEARTBEAT_TIMEOUT from ConfigService when SECONDS is absent', () => {
    const mockConfig = {
      get: jest.fn((key: string) => {
        if (key === 'GATEWAY_HEARTBEAT_TIMEOUT') return 300;
        return undefined;
      }),
    } as unknown as ConfigService;

    expect(getGatewayHeartbeatTimeoutMs(mockConfig)).toBe(300000);
  });

  it('should read GATEWAY_HEARTBEAT_TIMEOUT_SECONDS from process.env if ConfigService returns undefined', () => {
    process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = '1200';
    expect(getGatewayHeartbeatTimeoutMs()).toBe(1200000);
  });

  it('should read GATEWAY_HEARTBEAT_TIMEOUT from process.env if SECONDS is absent', () => {
    process.env.GATEWAY_HEARTBEAT_TIMEOUT = '450';
    expect(getGatewayHeartbeatTimeoutMs()).toBe(450000);
  });

  it('should fallback to default if config and env values are invalid or non-positive', () => {
    const mockConfig = {
      get: jest.fn(() => -100),
    } as unknown as ConfigService;
    process.env.GATEWAY_HEARTBEAT_TIMEOUT_SECONDS = 'not-a-number';

    expect(getGatewayHeartbeatTimeoutMs(mockConfig)).toBe(900000);
  });
});
