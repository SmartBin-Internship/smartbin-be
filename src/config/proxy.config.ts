import { Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';

/** Express named presets that are safe to pass through as strings */
const NAMED_PRESETS = new Set(['loopback', 'linklocal', 'uniquelocal']);

export function configureTrustProxy(
  app: NestExpressApplication,
  env: NodeJS.ProcessEnv = process.env,
): void {
  const logger = new Logger('ProxyConfig');
  const isProduction = (env.NODE_ENV ?? process.env.NODE_ENV) === 'production';
  const rawTrustedProxies = env.TRUSTED_PROXIES ?? env.TRUST_PROXY;
  const trustedProxies = rawTrustedProxies?.trim();

  if (!trustedProxies) {
    logger.warn(
      'TRUSTED_PROXIES (or TRUST_PROXY) is not configured. Express "trust proxy" is disabled by default (safe default). ' +
        'If running behind a reverse proxy (e.g. Nginx, Cloudflare, ALB), configure TRUSTED_PROXIES with trusted proxy IP(s)/CIDR(s) or "loopback".',
    );
    app.set('trust proxy', false);
    return;
  }

  if (trustedProxies === 'true') {
    logger.warn(
      'TRUSTED_PROXIES="true" trusts ALL proxies unconditionally. ' +
        'Consider using explicit IP/CIDR ranges for production deployments.',
    );
    app.set('trust proxy', true);
    return;
  }

  if (trustedProxies === 'false') {
    app.set('trust proxy', false);
    logger.log(
      'Trust proxy explicitly disabled (TRUSTED_PROXIES="false"). Direct peer IP will be used.',
    );
    return;
  }

  // Reject numeric hop-count values — they allow IP spoofing from direct clients
  if (/^\d+$/.test(trustedProxies)) {
    const errorMsg =
      `TRUSTED_PROXIES="${trustedProxies}" is a numeric hop count and has been REJECTED. ` +
      'Numeric values allow any directly-connected client to spoof X-Forwarded-For headers ' +
      'and bypass per-IP rate limiting. Use explicit IP addresses or CIDR ranges instead ' +
      '(e.g. "127.0.0.1", "10.0.0.0/8", "loopback").';
    logger.error(errorMsg);
    if (isProduction) {
      throw new Error(errorMsg);
    }
    return;
  }

  // Parse comma-separated list of IPs, CIDRs, or named presets
  const proxies = trustedProxies
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // Validate each entry is an IP, CIDR, or named preset — reject anything suspicious
  for (const proxy of proxies) {
    if (!NAMED_PRESETS.has(proxy) && !isValidIpOrCidr(proxy)) {
      const errorMsg =
        `TRUSTED_PROXIES contains invalid entry "${proxy}". ` +
        'Each value must be an IPv4/IPv6 address, a CIDR range, or one of: ' +
        'loopback, linklocal, uniquelocal. Proxy trust has NOT been configured.';
      logger.error(errorMsg);
      if (isProduction) {
        throw new Error(errorMsg);
      }
      return;
    }
  }

  app.set('trust proxy', proxies.length === 1 ? proxies[0] : proxies);
  logger.log(`Trust proxy configured with: ${proxies.join(', ')}`);
}

/**
 * Basic validation that a string looks like an IPv4/IPv6 address or CIDR range.
 * This is not an exhaustive validator — Express itself will reject truly malformed values.
 */
function isValidIpOrCidr(value: string): boolean {
  // IPv4: 1.2.3.4 or 10.0.0.0/8
  const ipv4 = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/;
  // IPv6: ::1, fe80::1, or with CIDR prefix
  const ipv6 = /^[0-9a-fA-F:.]+(\/\d{1,3})?$/;
  return ipv4.test(value) || ipv6.test(value);
}
