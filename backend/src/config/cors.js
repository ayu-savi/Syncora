import { env } from './env.js';

/**
 * Checks whether an incoming origin is permitted for cross-origin access.
 * In development, permits loopback aliases (localhost, 127.0.0.1) and private LAN IPs
 * (10.x.x.x, 192.168.x.x, 172.16-31.x.x) so mobile devices and dev machines can connect.
 */
export function isAllowedOrigin(origin) {
  if (!origin) return true;

  const allowedOrigins = new Set([env.CLIENT_URL]);
  if (env.CORS_ORIGIN) {
    for (const entry of env.CORS_ORIGIN.split(',')) {
      const trimmed = entry.trim();
      if (trimmed) {
        allowedOrigins.add(trimmed);
      }
    }
  }

  if (env.NODE_ENV !== 'production') {
    try {
      const parsed = new URL(origin);
      const host = parsed.hostname;

      // Allow loopback (localhost, 127.0.0.1)
      if (host === 'localhost' || host === '127.0.0.1') {
        return true;
      }

      // Allow private LAN IP ranges (RFC 1918)
      // 10.0.0.0/8
      // 172.16.0.0/12
      // 192.168.0.0/16
      const isPrivateLan =
        /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
        /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host);

      if (isPrivateLan) {
        return true;
      }

      // Allow loopback alias for env.CLIENT_URL if defined
      const clientUrl = new URL(env.CLIENT_URL);
      if (clientUrl.hostname === 'localhost' || clientUrl.hostname === '127.0.0.1') {
        const loopbackAlias = new URL(clientUrl);
        loopbackAlias.hostname = clientUrl.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
        allowedOrigins.add(loopbackAlias.origin);
      }
    } catch {
      return false;
    }
  }

  return allowedOrigins.has(origin);
}

export function corsOriginValidator(origin, callback) {
  callback(null, isAllowedOrigin(origin));
}

