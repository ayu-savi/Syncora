export function createMessageController(messageService) {
  return {
    list: async (req, res) => {
      const messages = await messageService.listMessages(
        req.params.workspaceId,
        req.auth.userId,
        req.query,
      );
      return res.json({
        success: true,
        data: { messages },
      });
    },

    create: async (req, res) => {
      const message = await messageService.createMessage(
        req.params.workspaceId,
        req.auth.userId,
        req.body,
      );
      return res.status(201).json({
        success: true,
        data: { message },
      });
    },
  };
}

