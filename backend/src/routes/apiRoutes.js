import { Router } from 'express';
import { authRoutes } from './authRoutes.js';
import { healthRoutes } from './healthRoutes.js';
import { notificationRoutes } from './notificationRoutes.js';
import { userRoutes } from './userRoutes.js';
import { workspaceRoutes } from './workspaceRoutes.js';
import { meetingRoutes } from './meetingRoutes.js';

export const apiRoutes = Router();

apiRoutes.get('/', (_req, res) => {
  res.json({
    success: true,
    data: {
      name: 'Syncora API',
      version: '1.0.0',
      status: 'running',
    },
  });
});

apiRoutes.use('/health', healthRoutes);
apiRoutes.use('/auth', authRoutes);
apiRoutes.use('/users', userRoutes);
apiRoutes.use('/notifications', notificationRoutes);
apiRoutes.use('/workspaces', workspaceRoutes);
apiRoutes.use('/meetings', meetingRoutes);
