import { NestExpressApplication } from '@nestjs/platform-express';
import { configureTrustProxy } from './proxy.config';

describe('configureTrustProxy', () => {
  let mockApp: { set: jest.Mock };

  beforeEach(() => {
    mockApp = {
      set: jest.fn(),
    };
  });

  describe('in production (NODE_ENV=production)', () => {
    const prodEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
    };

    it('should not throw and default trust proxy to false when TRUSTED_PROXIES is undefined', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...prodEnv,
          TRUSTED_PROXIES: undefined,
          TRUST_PROXY: undefined,
        });
      }).not.toThrow();
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', false);
    });

    it('should not throw and default trust proxy to false when TRUSTED_PROXIES is empty string', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...prodEnv,
          TRUSTED_PROXIES: '',
        });
      }).not.toThrow();
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', false);
    });

    it('should not throw and default trust proxy to false when TRUSTED_PROXIES is only whitespace', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...prodEnv,
          TRUSTED_PROXIES: '   ',
        });
      }).not.toThrow();
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', false);
    });

    it('should throw Error when TRUSTED_PROXIES is a numeric hop count', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...prodEnv,
          TRUSTED_PROXIES: '1',
        });
      }).toThrow(/numeric hop count and has been REJECTED/i);
      expect(mockApp.set).not.toHaveBeenCalled();
    });

    it('should throw Error when TRUSTED_PROXIES contains invalid entry', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...prodEnv,
          TRUSTED_PROXIES: 'invalid-host-name',
        });
      }).toThrow(/contains invalid entry "invalid-host-name"/i);
      expect(mockApp.set).not.toHaveBeenCalled();
    });

    it('should configure trust proxy to false when TRUSTED_PROXIES is "false"', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUSTED_PROXIES: 'false',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', false);
    });

    it('should configure trust proxy to true when TRUSTED_PROXIES is "true"', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUSTED_PROXIES: 'true',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', true);
    });

    it('should configure single named preset "loopback"', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUSTED_PROXIES: 'loopback',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', 'loopback');
    });

    it('should configure single IPv4 address', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUSTED_PROXIES: '127.0.0.1',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', '127.0.0.1');
    });

    it('should configure multiple proxies with CIDR ranges', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUSTED_PROXIES: 'loopback, 10.0.0.0/8, 172.16.0.0/12',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', [
        'loopback',
        '10.0.0.0/8',
        '172.16.0.0/12',
      ]);
    });

    it('should accept TRUST_PROXY fallback if TRUSTED_PROXIES is not set', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...prodEnv,
        TRUST_PROXY: '192.168.1.1',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', '192.168.1.1');
    });
  });

  describe('in development / non-production', () => {
    const devEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'development',
    };

    it('should not throw and default trust proxy to false when TRUSTED_PROXIES is unset', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...devEnv,
          TRUSTED_PROXIES: undefined,
          TRUST_PROXY: undefined,
        });
      }).not.toThrow();
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', false);
    });

    it('should not throw and not set trust proxy when numeric hop count is provided in dev', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...devEnv,
          TRUSTED_PROXIES: '2',
        });
      }).not.toThrow();
      expect(mockApp.set).not.toHaveBeenCalled();
    });

    it('should not throw and not set trust proxy when invalid entry is provided in dev', () => {
      expect(() => {
        configureTrustProxy(mockApp as unknown as NestExpressApplication, {
          ...devEnv,
          TRUSTED_PROXIES: 'untrusted-host',
        });
      }).not.toThrow();
      expect(mockApp.set).not.toHaveBeenCalled();
    });

    it('should configure trust proxy if valid config is provided in dev', () => {
      configureTrustProxy(mockApp as unknown as NestExpressApplication, {
        ...devEnv,
        TRUSTED_PROXIES: 'loopback',
      });
      expect(mockApp.set).toHaveBeenCalledWith('trust proxy', 'loopback');
    });
  });
});
