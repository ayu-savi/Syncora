import { logger } from '../config/logger.js';
import { Notification } from '../models/Notification.js';
import { ApiError } from '../utils/ApiError.js';
import { emitToUser } from '../socket/socketService.js';

export function formatNotification(notification) {
  return {
    _id: notification._id,
    userId: notification.userId,
    workspaceId: notification.workspaceId || null,
    type: notification.type,
    title: notification.title,
    body: notification.body || '',
    link: notification.link || '',
    readAt: notification.readAt || null,
    createdAt: notification.createdAt,
  };
}

export function createNotificationService(notifLogger = logger) {
  return {
    async createNotification({ userId, workspaceId = null, type, title, body = '', link = '' }) {
      if (!userId || !type || !title) {
        return null;
      }

      try {
        const created = await Notification.create({
          userId,
          workspaceId,
          type,
          title: String(title).slice(0, 200),
          body: String(body || '').slice(0, 1000),
          link: String(link || '').slice(0, 300),
          readAt: null,
        });

        const formatted = formatNotification(created);
        emitToUser(String(userId), 'notification:new', {
          notification: formatted,
        });

        return formatted;
      } catch (err) {
        notifLogger.warn({ err, userId, type }, 'Failed to persist or emit notification');
        return null;
      }
    },

    async listNotifications(userId, query = {}) {
      const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
      const filter = { userId };
      if (query.unreadOnly === true || query.unreadOnly === 'true') {
        filter.readAt = null;
      }

      const [notifications, unreadCount] = await Promise.all([
        Notification.find(filter)
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean(),
        Notification.countDocuments({ userId, readAt: null }),
      ]);

      return {
        notifications: notifications.map(formatNotification),
        unreadCount,
      };
    },

    async markAsRead(notificationId, userId) {
      const notification = await Notification.findOne({
        _id: notificationId,
        userId,
      });

      if (!notification) {
        throw new ApiError(404, 'NOT_FOUND', 'Notification was not found');
      }

      if (!notification.readAt) {
        notification.readAt = new Date();
        await notification.save();
      }

      return formatNotification(notification);
    },

    async markAllAsRead(userId) {
      const result = await Notification.updateMany(
        { userId, readAt: null },
        { $set: { readAt: new Date() } },
      );

      return {
        updatedCount: result.modifiedCount ?? result.nModified ?? 0,
      };
    },
  };
}

export const defaultNotificationService = createNotificationService();
