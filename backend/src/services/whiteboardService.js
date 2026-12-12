import { ApiError } from '../utils/ApiError.js';
import { Whiteboard } from '../models/Whiteboard.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';

function whiteboardNotFound() {
  return new ApiError(404, 'NOT_FOUND', 'Whiteboard was not found');
}

function formatWhiteboard(board) {
  const creator = board.createdBy;
  const updater = board.updatedBy;

  return {
    _id: board._id,
    workspaceId: board.workspaceId,
    title: board.title || 'Workspace Whiteboard',
    state: board.state || { elements: [], appState: {} },
    version: board.version || 1,
    createdBy: creator?._id || creator,
    creator: creator && typeof creator === 'object' && creator.name ? {
      _id: creator._id,
      name: creator.name,
      email: creator.email,
      avatarUrl: creator.avatarUrl,
    } : undefined,
    updatedBy: updater?._id || updater,
    updater: updater && typeof updater === 'object' && updater.name ? {
      _id: updater._id,
      name: updater.name,
      email: updater.email,
      avatarUrl: updater.avatarUrl,
    } : undefined,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
  };
}

export function createWhiteboardService(activityService = defaultActivityService) {
  return {
    async getOrCreateDefaultBoard(workspaceId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      let board = await Whiteboard.findOne({
        workspaceId,
        deletedAt: null,
      })
        .sort({ createdAt: 1 })
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      if (!board) {
        const created = await Whiteboard.create({
          workspaceId,
          title: 'Workspace Whiteboard',
          state: { elements: [], appState: {} },
          version: 1,
          createdBy: userId,
          updatedBy: userId,
          deletedAt: null,
        });

        board = await Whiteboard.findById(created._id)
          .populate('createdBy', 'name email avatarUrl')
          .populate('updatedBy', 'name email avatarUrl')
          .lean();
      }

      return formatWhiteboard(board);
    },

    async listWhiteboards(workspaceId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const boards = await Whiteboard.find({
        workspaceId,
        deletedAt: null,
      })
        .sort({ updatedAt: -1, createdAt: -1 })
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      if (boards.length === 0) {
        const defaultBoard = await this.getOrCreateDefaultBoard(workspaceId, userId);
        return [defaultBoard];
      }

      return boards.map(formatWhiteboard);
    },

    async getWhiteboard(workspaceId, whiteboardId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const board = await Whiteboard.findOne({
        _id: whiteboardId,
        workspaceId,
        deletedAt: null,
      })
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      if (!board) {
        throw whiteboardNotFound();
      }

      return formatWhiteboard(board);
    },

    async createWhiteboard(workspaceId, userId, data = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const created = await Whiteboard.create({
        workspaceId,
        title: data.title || 'Workspace Whiteboard',
        state: data.state || { elements: [], appState: {} },
        version: 1,
        createdBy: userId,
        updatedBy: userId,
        deletedAt: null,
      });

      const populated = await Whiteboard.findById(created._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      return formatWhiteboard(populated);
    },

    async updateWhiteboardState(workspaceId, whiteboardId, userId, { state, version }) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const board = await Whiteboard.findOne({
        _id: whiteboardId,
        workspaceId,
        deletedAt: null,
      });

      if (!board) {
        throw whiteboardNotFound();
      }

      if (version !== undefined && version !== null && Number(version) !== board.version) {
        throw new ApiError(
          409,
          'CONFLICT',
          'Whiteboard state conflict: the board has been updated by another action. Please reload to see the latest version.',
        );
      }

      board.state = state;
      board.version = (board.version || 1) + 1;
      board.updatedBy = userId;

      await board.save();

      const populated = await Whiteboard.findById(board._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      return formatWhiteboard(populated);
    },

    async clearWhiteboard(workspaceId, whiteboardId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const board = await Whiteboard.findOne({
        _id: whiteboardId,
        workspaceId,
        deletedAt: null,
      });

      if (!board) {
        throw whiteboardNotFound();
      }

      board.state = { elements: [], appState: {} };
      board.version = (board.version || 1) + 1;
      board.updatedBy = userId;

      await board.save();

      const populated = await Whiteboard.findById(board._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'whiteboard:cleared',
        metadata: {
          whiteboardId: board._id,
          title: board.title || 'Workspace Whiteboard',
        },
      });

      return formatWhiteboard(populated);
    },
  };
}

