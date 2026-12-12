export function createNotificationController(notificationService) {
  return {
    list: async (req, res) => {
      const result = await notificationService.listNotifications(
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: result,
      });
    },

    markRead: async (req, res) => {
      const notification = await notificationService.markAsRead(
        req.params.notificationId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { notification },
      });
    },

    markAllRead: async (req, res) => {
      const result = await notificationService.markAllAsRead(req.auth.userId);
      return res.json({
        success: true,
        data: result,
      });
    },
  };
}
