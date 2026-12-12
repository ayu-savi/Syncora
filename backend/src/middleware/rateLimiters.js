import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

export function isRateLimitingEnabled() {
  if (process.env.RATE_LIMIT_ENABLED === 'true') return true;
  if (process.env.RATE_LIMIT_ENABLED === 'false') return false;
  if (env.RATE_LIMIT_ENABLED === 'true') return true;
  if (env.RATE_LIMIT_ENABLED === 'false') return false;
  return (process.env.NODE_ENV || env.NODE_ENV) === 'production';
}

export function createRateLimiter({
  windowMs = env.RATE_LIMIT_WINDOW_MS,
  max = 40,
  code = 'RATE_LIMIT_EXCEEDED',
  message = 'Too many requests, please try again later',
  forceEnable = false,
} = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => (forceEnable ? false : !isRateLimitingEnabled()),
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code,
          message,
        },
      });
    },
  });
}

export const authRateLimiter = createRateLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_RATE_LIMIT_MAX,
  code: 'AUTH_RATE_LIMIT_EXCEEDED',
  message: 'Too many authentication attempts, please wait before trying again',
});

export const uploadRateLimiter = createRateLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.UPLOAD_RATE_LIMIT_MAX,
  code: 'UPLOAD_RATE_LIMIT_EXCEEDED',
  message: 'Too many file uploads in a short period, please try again shortly',
});

export const aiRateLimiter = createRateLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.AI_RATE_LIMIT_MAX,
  code: 'AI_RATE_LIMIT_EXCEEDED',
  message: 'AI processing rate limit exceeded, please try again shortly',
});
