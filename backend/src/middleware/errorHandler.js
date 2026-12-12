import { logger } from '../config/logger.js';

export function errorHandler(error, req, res, _next) {
  const statusCode = Number.isInteger(error.statusCode)
    ? error.statusCode
    : Number.isInteger(error.status) && error.status >= 400
      ? error.status
      : 500;
  const code = error.code
    ?? (error.type === 'entity.parse.failed' ? 'INVALID_JSON' : statusCode >= 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST');
  const message = statusCode >= 500 ? 'An unexpected server error occurred' : error.message;

  if (statusCode >= 500) {
    logger.error({ err: error, method: req.method, path: req.originalUrl }, 'Request failed');
  }

  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(error.details ? { details: error.details } : {}),
    },
  });
}
