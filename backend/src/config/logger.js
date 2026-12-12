import pino from 'pino';
import { env } from './env.js';

export function createLogger(destination = process.stdout) {
  return pino({
    level: env.LOG_LEVEL,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["proxy-authorization"]',
        'req.headers["x-api-key"]',
        'req.headers["x-access-token"]',
        'req.headers["x-auth-token"]',
        'res.headers["set-cookie"]',
        'res.headers.authorization',
        'res.headers["x-access-token"]',
      ],
      censor: '[REDACTED]',
    },
  }, destination);
}

export const logger = createLogger();
