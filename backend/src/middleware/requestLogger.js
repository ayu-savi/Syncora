import pinoHttp from 'pino-http';
import { logger } from '../config/logger.js';

export function createRequestLogger(loggerInstance = logger) {
  return pinoHttp({
    logger: loggerInstance,
    customLogLevel(_req, res, error) {
      if (res.statusCode === 503) return 'warn';
      if (error || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
  });
}

export const requestLogger = createRequestLogger();
