import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { defaultNotificationService } from '../services/notificationService.js';
import { createNotificationController } from '../controllers/notificationController.js';

const notificationIdParamsSchema = z.object({
  notificationId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid notification ID format'),
});

const listNotificationsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
  unreadOnly: z.enum(['true', 'false']).optional(),
});

export function createNotificationRoutes(notificationService = defaultNotificationService) {
  const router = Router();
  const controller = createNotificationController(notificationService);

  router.use(authenticate);

  router.get(
    '/',
    validate({ query: listNotificationsQuerySchema }),
    controller.list,
  );

  router.patch('/read-all', controller.markAllRead);

  router.patch(
    '/:notificationId/read',
    validate({ params: notificationIdParamsSchema }),
    controller.markRead,
  );

  return router;
}

export const notificationRoutes = createNotificationRoutes();
