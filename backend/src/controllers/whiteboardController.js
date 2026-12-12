import { emitToWhiteboard } from '../socket/socketService.js';

export function createWhiteboardController(whiteboardService) {
  return {
    getDefault: async (req, res) => {
      const whiteboard = await whiteboardService.getOrCreateDefaultBoard(
        req.params.workspaceId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { whiteboard },
      });
    },

    list: async (req, res) => {
      const whiteboards = await whiteboardService.listWhiteboards(
        req.params.workspaceId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { whiteboards },
      });
    },

    get: async (req, res) => {
      const whiteboard = await whiteboardService.getWhiteboard(
        req.params.workspaceId,
        req.params.whiteboardId,
        req.auth.userId,
      );
      return res.json({
        success: true,
        data: { whiteboard },
      });
    },

    create: async (req, res) => {
      const whiteboard = await whiteboardService.createWhiteboard(
        req.params.workspaceId,
        req.auth.userId,
        req.body,
      );
      return res.status(201).json({
        success: true,
        data: { whiteboard },
      });
    },

    updateState: async (req, res) => {
      const whiteboard = await whiteboardService.updateWhiteboardState(
        req.params.workspaceId,
        req.params.whiteboardId,
        req.auth.userId,
        req.body,
      );
      emitToWhiteboard(req.params.workspaceId, 'whiteboard:synced', { whiteboard });
      return res.json({
        success: true,
        data: { whiteboard },
      });
    },

    updateDefaultState: async (req, res) => {
      const defaultBoard = await whiteboardService.getOrCreateDefaultBoard(
        req.params.workspaceId,
        req.auth.userId,
      );
      const whiteboard = await whiteboardService.updateWhiteboardState(
        req.params.workspaceId,
        defaultBoard._id,
        req.auth.userId,
        req.body,
      );
      emitToWhiteboard(req.params.workspaceId, 'whiteboard:synced', { whiteboard });
      return res.json({
        success: true,
        data: { whiteboard },
      });
    },

    clear: async (req, res) => {
      const whiteboard = await whiteboardService.clearWhiteboard(
        req.params.workspaceId,
        req.params.whiteboardId,
        req.auth.userId,
      );
      emitToWhiteboard(req.params.workspaceId, 'whiteboard:clear', { whiteboard });
      return res.json({
        success: true,
        data: { whiteboard },
      });
    },
  };
}

