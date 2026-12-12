import { Router } from 'express';
import { getDatabaseStatus } from '../config/database.js';

export const healthRoutes = Router();

healthRoutes.get('/', (_req, res) => {
  const database = getDatabaseStatus();
  const status = database === 'connected' ? 'ok' : 'degraded';

  res.status(status === 'ok' ? 200 : 503).json({
    success: status === 'ok',
    data: {
      status,
      service: 'syncora-api',
      database,
      timestamp: new Date().toISOString(),
    },
  });
});
