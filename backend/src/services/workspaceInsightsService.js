import { defaultAiProvider } from '../ai/aiProvider.js';
import { FileRecord } from '../models/FileRecord.js';
import { Meeting } from '../models/Meeting.js';
import { MeetingIntelligence } from '../models/MeetingIntelligence.js';
import { Message } from '../models/Message.js';
import { Note } from '../models/Note.js';
import { Task } from '../models/Task.js';
import { formatFileRecord } from './fileService.js';
import { formatMeeting } from './meetingService.js';
import { formatNote } from './noteService.js';
import { formatTask } from './taskService.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createWorkspaceInsightsService(aiProvider = defaultAiProvider) {
  return {
    async getInsights(workspaceId, userId) {
      const { workspace } = await assertActiveWorkspaceMember(workspaceId, userId);

      const now = new Date();

      const [recentMeetings, intelligenceDocs, tasks] = await Promise.all([
        Meeting.find({ workspaceId, deletedAt: null })
          .sort({ updatedAt: -1 })
          .limit(8)
          .lean(),
        MeetingIntelligence.find({ workspaceId, status: 'ready' })
          .sort({ generatedAt: -1, updatedAt: -1 })
          .limit(8)
          .lean(),
        Task.find({ workspaceId, deletedAt: null })
          .sort({ updatedAt: -1 })
          .lean(),
      ]);

      const recentDecisions = [];
      for (const doc of intelligenceDocs) {
        if (Array.isArray(doc.decisions)) {
          for (const decision of doc.decisions) {
            if (decision && !recentDecisions.includes(decision)) {
              recentDecisions.push(decision);
            }
            if (recentDecisions.length >= 10) break;
          }
        }
        if (recentDecisions.length >= 10) break;
      }

      const taskStats = {
        total: tasks.length,
        todo: 0,
        inProgress: 0,
        done: 0,
        blocked: 0,
        overdue: 0,
      };
      const overdueOrBlockedTasks = [];

      for (const task of tasks) {
        if (task.status === 'todo') taskStats.todo += 1;
        else if (task.status === 'in_progress') taskStats.inProgress += 1;
        else if (task.status === 'done') taskStats.done += 1;
        else if (task.status === 'blocked') taskStats.blocked += 1;

        const isOverdue = Boolean(
          task.dueDate &&
            task.status !== 'done' &&
            new Date(task.dueDate).getTime() < now.getTime(),
        );
        if (isOverdue) {
          taskStats.overdue += 1;
        }

        if ((task.status === 'blocked' || isOverdue) && overdueOrBlockedTasks.length < 10) {
          overdueOrBlockedTasks.push({
            _id: task._id,
            title: task.title,
            status: task.status,
            priority: task.priority,
            dueDate: task.dueDate ? new Date(task.dueDate).toISOString() : null,
          });
        }
      }

      const insights = await aiProvider.generateWorkspaceInsights({
        workspaceName: workspace.name,
        recentMeetings,
        recentDecisions,
        taskStats,
        overdueOrBlockedTasks,
      });

      return {
        workspaceId,
        generatedAt: now.toISOString(),
        metrics: {
          taskStats,
          meetingCount: recentMeetings.length,
          decisionCount: recentDecisions.length,
        },
        insights,
      };
    },

    async searchWorkspace(workspaceId, userId, rawQuery) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const trimmed = String(rawQuery || '').trim();
      const pattern = new RegExp(escapeRegex(trimmed), 'i');

      const [tasks, notes, files, messages, meetings] = await Promise.all([
        Task.find({
          workspaceId,
          deletedAt: null,
          $or: [{ title: pattern }, { description: pattern }],
        })
          .sort({ updatedAt: -1 })
          .limit(8)
          .populate('createdBy', 'name email avatarUrl')
          .populate('assigneeId', 'name email avatarUrl')
          .lean(),
        Note.find({
          workspaceId,
          deletedAt: null,
          $or: [{ title: pattern }, { content: pattern }],
        })
          .sort({ updatedAt: -1 })
          .limit(8)
          .populate('createdBy', 'name email avatarUrl')
          .lean(),
        FileRecord.find({
          workspaceId,
          deletedAt: null,
          filename: pattern,
        })
          .sort({ createdAt: -1 })
          .limit(8)
          .populate('uploadedBy', 'name email')
          .lean(),
        Message.find({
          workspaceId,
          deletedAt: null,
          content: pattern,
        })
          .sort({ createdAt: -1 })
          .limit(8)
          .populate('senderId', 'name email avatarUrl')
          .lean(),
        Meeting.find({
          workspaceId,
          deletedAt: null,
          $or: [{ title: pattern }, { description: pattern }],
        })
          .sort({ updatedAt: -1 })
          .limit(8)
          .populate('createdBy', 'name email avatarUrl')
          .lean(),
      ]);

      const formattedMessages = messages.map((msg) => ({
        _id: msg._id,
        workspaceId: msg.workspaceId,
        content: msg.content,
        sender: msg.senderId?.name
          ? { _id: msg.senderId._id, name: msg.senderId.name }
          : undefined,
        createdAt: msg.createdAt,
      }));

      const results = {
        tasks: tasks.map(formatTask),
        notes: notes.map(formatNote),
        files: files.map(formatFileRecord),
        messages: formattedMessages,
        meetings: meetings.map((m) => formatMeeting(m)),
      };

      const totalCount =
        results.tasks.length +
        results.notes.length +
        results.files.length +
        results.messages.length +
        results.meetings.length;

      return {
        query: trimmed,
        totalCount,
        results,
      };
    },
  };
}

export const defaultWorkspaceInsightsService = createWorkspaceInsightsService();
