import { ApiError } from '../utils/ApiError.js';
import { Task } from '../models/Task.js';
import { WorkspaceMember } from '../models/WorkspaceMember.js';
import { assertActiveWorkspaceMember, assertWorkspaceMeetingExists } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';
import { defaultNotificationService } from './notificationService.js';

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function taskNotFound() {
  return new ApiError(404, 'NOT_FOUND', 'Task was not found');
}

export function formatTask(task) {
  const creator = task.createdBy;
  const updater = task.updatedBy;
  const assignee = task.assigneeId;

  return {
    _id: task._id,
    workspaceId: task.workspaceId,
    title: task.title,
    description: task.description || '',
    status: task.status,
    priority: task.priority,
    assigneeId: assignee?._id || assignee || null,
    assignee:
      assignee && typeof assignee === 'object' && assignee.name
        ? {
            _id: assignee._id,
            name: assignee.name,
            email: assignee.email,
            avatarUrl: assignee.avatarUrl,
          }
        : null,
    dueDate: task.dueDate ? (task.dueDate instanceof Date ? task.dueDate.toISOString() : task.dueDate) : null,
    source: task.source || 'manual',
    sourceMeetingId: task.sourceMeetingId || null,
    createdBy: creator?._id || creator,
    creator:
      creator && typeof creator === 'object' && creator.name
        ? {
            _id: creator._id,
            name: creator.name,
            email: creator.email,
            avatarUrl: creator.avatarUrl,
          }
        : undefined,
    updatedBy: updater?._id || updater || null,
    updater:
      updater && typeof updater === 'object' && updater.name
        ? {
            _id: updater._id,
            name: updater.name,
            email: updater.email,
            avatarUrl: updater.avatarUrl,
          }
        : undefined,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

export function createTaskService(
  activityService = defaultActivityService,
  notificationService = defaultNotificationService,
) {
  return {
    async listTasks(workspaceId, userId, options = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const filter = {
        workspaceId,
        deletedAt: null,
      };

      if (options.status) {
        filter.status = options.status;
      }

      if (options.priority) {
        filter.priority = options.priority;
      }

      if (options.assigneeId) {
        filter.assigneeId = options.assigneeId;
      }

      if (options.sourceMeetingId) {
        filter.sourceMeetingId = options.sourceMeetingId;
      }

      if (options.search) {
        const escaped = escapeRegex(options.search);
        filter.$or = [
          { title: { $regex: escaped, $options: 'i' } },
          { description: { $regex: escaped, $options: 'i' } },
        ];
      }

      const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 100);

      const tasks = await Task.find(filter)
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(limit)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .populate('assigneeId', 'name email avatarUrl')
        .lean();

      return tasks.map(formatTask);
    },

    async getTask(workspaceId, taskId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const task = await Task.findOne({
        _id: taskId,
        workspaceId,
        deletedAt: null,
      })
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .populate('assigneeId', 'name email avatarUrl')
        .lean();

      if (!task) {
        throw taskNotFound();
      }

      return formatTask(task);
    },

    async createTask(workspaceId, userId, data) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      if (data.assigneeId) {
        const assigneeMembership = await WorkspaceMember.findOne({
          workspaceId,
          userId: data.assigneeId,
          status: 'active',
          deletedAt: null,
        });

        if (!assigneeMembership) {
          throw new ApiError(400, 'INVALID_ASSIGNEE', 'Assignee must be an active member of this workspace');
        }
      }

      if (data.sourceMeetingId) {
        await assertWorkspaceMeetingExists(workspaceId, data.sourceMeetingId);
      }

      const sourceMeetingId = data.sourceMeetingId || null;

      const created = await Task.create({
        workspaceId,
        title: data.title,
        description: data.description || '',
        status: data.status || 'todo',
        priority: data.priority || 'medium',
        assigneeId: data.assigneeId || null,
        dueDate: data.dueDate || null,
        source: sourceMeetingId ? 'meeting-linked' : 'manual',
        sourceMeetingId,
        createdBy: userId,
        updatedBy: userId,
        deletedAt: null,
      });

      const populated = await Task.findById(created._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .populate('assigneeId', 'name email avatarUrl')
        .lean();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'task:created',
        metadata: {
          taskId: created._id,
          title: created.title,
          status: created.status,
          priority: created.priority,
          ...(sourceMeetingId ? { sourceMeetingId, source: created.source } : {}),
        },
      });

      if (created.assigneeId && String(created.assigneeId) !== String(userId)) {
        await notificationService.createNotification({
          userId: created.assigneeId,
          workspaceId,
          type: 'task:assigned',
          title: `Assigned task: ${created.title}`,
          body: `Priority: ${created.priority}`,
          link: `/workspaces/${workspaceId}/tasks`,
        });
      }

      return formatTask(populated);
    },

    async updateTask(workspaceId, taskId, userId, data) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const task = await Task.findOne({
        _id: taskId,
        workspaceId,
        deletedAt: null,
      });

      if (!task) {
        throw taskNotFound();
      }

      const previousAssigneeId = task.assigneeId ? String(task.assigneeId) : null;

      if (data.assigneeId !== undefined && data.assigneeId !== null) {
        const assigneeMembership = await WorkspaceMember.findOne({
          workspaceId,
          userId: data.assigneeId,
          status: 'active',
          deletedAt: null,
        });

        if (!assigneeMembership) {
          throw new ApiError(400, 'INVALID_ASSIGNEE', 'Assignee must be an active member of this workspace');
        }
      }

      if (data.title !== undefined) {
        task.title = data.title;
      }
      if (data.description !== undefined) {
        task.description = data.description;
      }
      if (data.status !== undefined) {
        task.status = data.status;
      }
      if (data.priority !== undefined) {
        task.priority = data.priority;
      }
      if (data.assigneeId !== undefined) {
        task.assigneeId = data.assigneeId;
      }
      if (data.dueDate !== undefined) {
        task.dueDate = data.dueDate;
      }
      if (data.sourceMeetingId !== undefined) {
        if (data.sourceMeetingId) {
          await assertWorkspaceMeetingExists(workspaceId, data.sourceMeetingId);
          task.sourceMeetingId = data.sourceMeetingId;
          if (!task.source || task.source === 'manual') {
            task.source = 'meeting-linked';
          }
        } else {
          task.sourceMeetingId = null;
          if (task.source === 'meeting-linked') {
            task.source = 'manual';
          }
        }
      }
      task.updatedBy = userId;

      await task.save();

      const populated = await Task.findById(task._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .populate('assigneeId', 'name email avatarUrl')
        .lean();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'task:updated',
        metadata: {
          taskId: task._id,
          title: task.title,
          status: task.status,
          priority: task.priority,
        },
      });

      if (
        task.assigneeId &&
        String(task.assigneeId) !== previousAssigneeId &&
        String(task.assigneeId) !== String(userId)
      ) {
        await notificationService.createNotification({
          userId: task.assigneeId,
          workspaceId,
          type: 'task:assigned',
          title: `Assigned task: ${task.title}`,
          body: `Status: ${task.status}`,
          link: `/workspaces/${workspaceId}/tasks`,
        });
      }

      return formatTask(populated);
    },

    async deleteTask(workspaceId, taskId, userId) {
      const { membership } = await assertActiveWorkspaceMember(workspaceId, userId);

      const task = await Task.findOne({
        _id: taskId,
        workspaceId,
        deletedAt: null,
      });

      if (!task) {
        throw taskNotFound();
      }

      const isCreator = task.createdBy.toString() === userId.toString();
      const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin';

      if (!isCreator && !isOwnerOrAdmin) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to delete this task');
      }

      task.deletedAt = new Date();
      await task.save();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'task:deleted',
        metadata: {
          taskId: task._id,
          title: task.title,
        },
      });

      return { success: true };
    },
  };
}

