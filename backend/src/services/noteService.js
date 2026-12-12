import { ApiError } from '../utils/ApiError.js';
import { Note } from '../models/Note.js';
import { assertActiveWorkspaceMember, assertWorkspaceMeetingExists } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function noteNotFound() {
  return new ApiError(404, 'NOT_FOUND', 'Note was not found');
}

export function formatNote(note) {
  const creator = note.createdBy;
  const updater = note.updatedBy;
  const resolvedMeetingId = note.sourceMeetingId || note.linkedMeetingId || null;
  return {
    _id: note._id,
    workspaceId: note.workspaceId,
    title: note.title,
    content: note.content || '',
    tags: note.tags || [],
    sourceMeetingId: resolvedMeetingId,
    linkedMeetingId: resolvedMeetingId,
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
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

export function createNoteService(activityService = defaultActivityService) {
  return {
    async listNotes(workspaceId, userId, options = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const filter = {
        workspaceId,
        deletedAt: null,
      };

      if (options.tag) {
        filter.tags = options.tag;
      }

      if (options.sourceMeetingId) {
        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              { sourceMeetingId: options.sourceMeetingId },
              { linkedMeetingId: options.sourceMeetingId },
            ],
          },
        ];
      }

      if (options.search) {
        const escaped = escapeRegex(options.search);
        filter.$or = [
          { title: { $regex: escaped, $options: 'i' } },
          { content: { $regex: escaped, $options: 'i' } },
        ];
      }

      const limit = Math.min(Math.max(Number(options.limit) || 50, 1), 100);

      const notes = await Note.find(filter)
        .sort({ updatedAt: -1, createdAt: -1 })
        .limit(limit)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      return notes.map(formatNote);
    },

    async getNote(workspaceId, noteId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const note = await Note.findOne({
        _id: noteId,
        workspaceId,
        deletedAt: null,
      })
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      if (!note) {
        throw noteNotFound();
      }

      return formatNote(note);
    },

    async createNote(workspaceId, userId, data) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const resolvedMeetingId = data.sourceMeetingId || data.linkedMeetingId || null;
      if (resolvedMeetingId) {
        await assertWorkspaceMeetingExists(workspaceId, resolvedMeetingId);
      }

      const created = await Note.create({
        workspaceId,
        title: data.title,
        content: data.content || '',
        tags: data.tags || [],
        sourceMeetingId: resolvedMeetingId,
        linkedMeetingId: resolvedMeetingId,
        createdBy: userId,
        updatedBy: userId,
        deletedAt: null,
      });

      const populated = await Note.findById(created._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'note:created',
        metadata: {
          noteId: created._id,
          title: created.title,
          ...(resolvedMeetingId ? { sourceMeetingId: resolvedMeetingId } : {}),
        },
      });

      return formatNote(populated);
    },

    async updateNote(workspaceId, noteId, userId, data) {
      const { membership } = await assertActiveWorkspaceMember(workspaceId, userId);

      const note = await Note.findOne({
        _id: noteId,
        workspaceId,
        deletedAt: null,
      });

      if (!note) {
        throw noteNotFound();
      }

      const isCreator = note.createdBy.toString() === userId.toString();
      const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin';

      if (!isCreator && !isOwnerOrAdmin) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update this note');
      }

      if (data.title !== undefined) {
        note.title = data.title;
      }
      if (data.content !== undefined) {
        note.content = data.content;
      }
      if (data.tags !== undefined) {
        note.tags = data.tags;
      }
      if (data.sourceMeetingId !== undefined || data.linkedMeetingId !== undefined) {
        const nextMeetingId =
          data.sourceMeetingId !== undefined ? data.sourceMeetingId : data.linkedMeetingId;
        if (nextMeetingId) {
          await assertWorkspaceMeetingExists(workspaceId, nextMeetingId);
        }
        note.sourceMeetingId = nextMeetingId || null;
        note.linkedMeetingId = nextMeetingId || null;
      }
      note.updatedBy = userId;

      await note.save();

      const populated = await Note.findById(note._id)
        .populate('createdBy', 'name email avatarUrl')
        .populate('updatedBy', 'name email avatarUrl')
        .lean();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'note:updated',
        metadata: {
          noteId: note._id,
          title: note.title,
        },
      });

      return formatNote(populated);
    },

    async deleteNote(workspaceId, noteId, userId) {
      const { membership } = await assertActiveWorkspaceMember(workspaceId, userId);

      const note = await Note.findOne({
        _id: noteId,
        workspaceId,
        deletedAt: null,
      });

      if (!note) {
        throw noteNotFound();
      }

      const isCreator = note.createdBy.toString() === userId.toString();
      const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin';

      if (!isCreator && !isOwnerOrAdmin) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to delete this note');
      }

      note.deletedAt = new Date();
      await note.save();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'note:deleted',
        metadata: {
          noteId: note._id,
          title: note.title,
        },
      });

      return { success: true };
    },
  };
}

