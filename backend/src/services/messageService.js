import { Message } from '../models/Message.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';
import { emitToWorkspace } from '../socket/socketService.js';
import { defaultActivityService } from './activityService.js';

function formatMessage(msg) {
  const sender = msg.senderId;
  return {
    _id: msg._id,
    workspaceId: msg.workspaceId,
    channel: msg.channel,
    senderId: sender?._id || sender,
    sender: sender && typeof sender === 'object' && sender.name ? {
      _id: sender._id,
      name: sender.name,
      email: sender.email,
      avatarUrl: sender.avatarUrl,
    } : undefined,
    content: msg.content,
    metadata: msg.metadata || {},
    createdAt: msg.createdAt,
    updatedAt: msg.updatedAt,
  };
}

export function createMessageService(activityService = defaultActivityService) {
  return {
    async listMessages(workspaceId, userId, options = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const channel = options.channel || 'workspace';
      const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 100);

      const filter = {
        workspaceId,
        channel,
        deletedAt: null,
      };

      if (options.before) {
        filter.createdAt = { $lt: new Date(options.before) };
      }

      // Query latest messages and sort chronologically
      const messages = await Message.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('senderId', 'name email avatarUrl')
        .lean();

      return messages.reverse().map(formatMessage);
    },

    async createMessage(workspaceId, userId, data) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const created = await Message.create({
        workspaceId,
        channel: data.channel || 'workspace',
        senderId: userId,
        content: data.content,
        metadata: data.metadata || {},
      });

      const populated = await Message.findById(created._id)
        .populate('senderId', 'name email avatarUrl')
        .lean();

      const formatted = formatMessage(populated);

      // Deliver new message in real time to authorized workspace room
      emitToWorkspace(workspaceId, 'workspace:message', formatted);

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'message:sent',
        metadata: {
          messageId: created._id,
          channel: created.channel,
        },
      });

      return formatted;
    },
  };
}

