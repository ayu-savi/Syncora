import { ApiError } from '../utils/ApiError.js';
import { FileRecord } from '../models/FileRecord.js';
import { Meeting } from '../models/Meeting.js';
import { MeetingParticipant } from '../models/MeetingParticipant.js';
import { Note } from '../models/Note.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';
import { formatFileRecord } from './fileService.js';
import { formatNote } from './noteService.js';
import { formatTask } from './taskService.js';
import { emitToMeeting } from '../socket/socketService.js';

export function formatMeeting(meeting, membership = null, userId = null) {
  const creator = meeting.createdBy;
  const formatted = {
    _id: meeting._id,
    workspaceId: meeting.workspaceId,
    title: meeting.title,
    description: meeting.description || '',
    status: meeting.status,
    scheduledStartAt: meeting.scheduledStartAt ? meeting.scheduledStartAt.toISOString() : null,
    scheduledEndAt: meeting.scheduledEndAt ? meeting.scheduledEndAt.toISOString() : null,
    startedAt: meeting.startedAt ? meeting.startedAt.toISOString() : null,
    endedAt: meeting.endedAt ? meeting.endedAt.toISOString() : null,
    recordingEnabled: Boolean(meeting.recordingEnabled),
    transcriptEnabled: Boolean(meeting.transcriptEnabled),
    summaryStatus: meeting.summaryStatus || 'pending',
    createdBy: creator?._id || creator,
    creator:
      creator && typeof creator === 'object' && creator.name
        ? {
            _id: creator._id,
            name: creator.name,
            email: creator.email,
            avatarUrl: creator.avatarUrl || null,
          }
        : undefined,
    createdAt: meeting.createdAt,
    updatedAt: meeting.updatedAt,
  };

  if (membership && userId) {
    const creatorId = creator?._id || creator;
    const isHost = Boolean(creatorId && String(creatorId) === String(userId));
    const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin';
    formatted.callerRole = membership.role;
    formatted.canManage = isHost || isOwnerOrAdmin;
  }

  return formatted;
}

export function formatParticipant(participant) {
  const user = participant.userId;
  return {
    _id: participant._id,
    meetingId: participant.meetingId,
    userId: user?._id || user || null,
    user:
      user && typeof user === 'object' && user.name
        ? {
            _id: user._id,
            name: user.name,
            email: user.email,
            avatarUrl: user.avatarUrl || null,
          }
        : undefined,
    displayName: participant.displayName,
    role: participant.role,
    joinedAt: participant.joinedAt ? participant.joinedAt.toISOString() : null,
    leftAt: participant.leftAt ? participant.leftAt.toISOString() : null,
    createdAt: participant.createdAt,
    updatedAt: participant.updatedAt,
  };
}

export function createMeetingService(activityService = defaultActivityService) {
  return {
    async createMeeting(workspaceId, userId, data) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const isScheduled = Boolean(data.scheduledStartAt);
      const now = new Date();

      const status = isScheduled ? 'scheduled' : 'live';
      const startedAt = isScheduled ? null : now;
      const scheduledStartAt = isScheduled ? data.scheduledStartAt : null;
      const scheduledEndAt = isScheduled ? data.scheduledEndAt || null : null;

      const meeting = await Meeting.create({
        workspaceId,
        title: data.title,
        description: data.description || '',
        createdBy: userId,
        status,
        scheduledStartAt,
        scheduledEndAt,
        startedAt,
        endedAt: null,
        recordingEnabled: Boolean(data.recordingEnabled),
        transcriptEnabled: Boolean(data.transcriptEnabled),
        summaryStatus: 'pending',
        deletedAt: null,
      });

      // If instant meeting starts live, record initial host participant attendance
      if (status === 'live') {
        const user = await User.findById(userId).lean();
        await MeetingParticipant.create({
          meetingId: meeting._id,
          userId,
          displayName: user?.name || 'Host',
          role: 'host',
          joinedAt: startedAt,
          leftAt: null,
        });
      }

      const populated = await Meeting.findById(meeting._id)
        .populate('createdBy', 'name email avatarUrl')
        .lean();

      // Record activity event fail-safely
      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'meeting:created',
        metadata: {
          meetingId: meeting._id,
          title: meeting.title,
          status: meeting.status,
        },
      });

      return formatMeeting(populated);
    },

    async listMeetings(workspaceId, userId, query = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const page = Math.max(Number(query.page) || 1, 1);
      const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
      const skip = (page - 1) * limit;

      const filter = {
        workspaceId,
        deletedAt: null,
      };

      if (query.status) {
        filter.status = query.status;
      }

      if (query.from || query.to) {
        filter.scheduledStartAt = {};
        if (query.from) filter.scheduledStartAt.$gte = query.from;
        if (query.to) filter.scheduledStartAt.$lte = query.to;
      }

      // Sort upcoming scheduled earliest first; past/ended newest ended first
      let sort;
      if (query.status === 'scheduled') {
        sort = { scheduledStartAt: 1, createdAt: 1 };
      } else if (query.status === 'ended') {
        sort = { endedAt: -1, scheduledStartAt: -1, createdAt: -1 };
      } else if (query.status === 'live') {
        sort = { startedAt: -1, createdAt: -1 };
      } else {
        sort = { scheduledStartAt: 1, createdAt: -1 };
      }

      const [meetings, total] = await Promise.all([
        Meeting.find(filter)
          .sort(sort)
          .skip(skip)
          .limit(limit)
          .populate('createdBy', 'name email avatarUrl')
          .lean(),
        Meeting.countDocuments(filter),
      ]);

      const totalPages = Math.ceil(total / limit) || 1;

      return {
        meetings: meetings.map(formatMeeting),
        pagination: {
          page,
          limit,
          total,
          totalPages,
        },
      };
    },

    async getMeeting(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      })
        .populate('createdBy', 'name email avatarUrl')
        .lean();

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      // Prevent non-members from discovering private workspace meeting data
      const { membership } = await assertActiveWorkspaceMember(meeting.workspaceId, userId);

      return formatMeeting(meeting, membership, userId);
    },

    async updateMeeting(meetingId, userId, data) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      });

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      const { membership } = await assertActiveWorkspaceMember(
        meeting.workspaceId,
        userId,
      );

      // Permission check: Host, Workspace Owner, or Workspace Admin
      const isHost = meeting.createdBy.equals(userId);
      const isOwnerOrAdmin =
        membership.role === 'owner' || membership.role === 'admin';

      if (!isHost && !isOwnerOrAdmin) {
        throw new ApiError(
          403,
          'FORBIDDEN',
          'Only workspace owners, admins, or the meeting host can modify this meeting',
        );
      }

      let transitionActivityType = null;

      // Handle status transitions
      if (data.status !== undefined) {
        if (meeting.status === 'ended') {
          throw new ApiError(
            400,
            'ILLEGAL_STATUS_TRANSITION',
            'Ended meetings are terminal and cannot transition to another status',
          );
        }

        if (meeting.status === 'scheduled') {
          if (data.status === 'live') {
            meeting.status = 'live';
            meeting.startedAt = new Date();
            transitionActivityType = 'meeting:started';

            // Add host to attendance if not already present
            const existingHost = await MeetingParticipant.findOne({
              meetingId: meeting._id,
              userId,
            });
            if (!existingHost) {
              const user = await User.findById(userId).lean();
              await MeetingParticipant.create({
                meetingId: meeting._id,
                userId,
                displayName: user?.name || 'Host',
                role: 'host',
                joinedAt: meeting.startedAt,
                leftAt: null,
              });
            }
          } else if (data.status === 'ended') {
            meeting.status = 'ended';
            meeting.endedAt = new Date();
            transitionActivityType = 'meeting:ended';
            emitToMeeting(meeting._id, 'meeting:ended', { meetingId: meeting._id });
          } else {
            throw new ApiError(
              400,
              'ILLEGAL_STATUS_TRANSITION',
              `Cannot transition meeting from '${meeting.status}' to '${data.status}'`,
            );
          }
        } else if (meeting.status === 'live') {
          if (data.status === 'ended') {
            meeting.status = 'ended';
            meeting.endedAt = new Date();
            transitionActivityType = 'meeting:ended';

            // Close all active participant records
            await MeetingParticipant.updateMany(
              { meetingId: meeting._id, leftAt: null },
              { $set: { leftAt: meeting.endedAt } },
            );

            emitToMeeting(meeting._id, 'meeting:ended', { meetingId: meeting._id });
          } else {
            throw new ApiError(
              400,
              'ILLEGAL_STATUS_TRANSITION',
              `Cannot transition meeting from '${meeting.status}' to '${data.status}'`,
            );
          }
        }
      }

      // Handle metadata updates
      if (data.title !== undefined) {
        meeting.title = data.title;
      }
      if (data.description !== undefined) {
        meeting.description = data.description;
      }
      if (data.scheduledStartAt !== undefined) {
        if (meeting.status === 'ended') {
          throw new ApiError(
            400,
            'ILLEGAL_STATUS_TRANSITION',
            'Cannot update schedule dates for an ended meeting',
          );
        }
        meeting.scheduledStartAt = data.scheduledStartAt;
      }
      if (data.scheduledEndAt !== undefined) {
        if (meeting.status === 'ended') {
          throw new ApiError(
            400,
            'ILLEGAL_STATUS_TRANSITION',
            'Cannot update schedule dates for an ended meeting',
          );
        }
        meeting.scheduledEndAt = data.scheduledEndAt;
      }
      if (data.recordingEnabled !== undefined) {
        meeting.recordingEnabled = Boolean(data.recordingEnabled);
      }
      if (data.transcriptEnabled !== undefined) {
        meeting.transcriptEnabled = Boolean(data.transcriptEnabled);
      }

      // Validate date bounds if dates were modified
      if (
        meeting.scheduledEndAt &&
        meeting.scheduledStartAt &&
        meeting.scheduledEndAt <= meeting.scheduledStartAt
      ) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'Scheduled end time must be after scheduled start time',
        );
      }

      await meeting.save();

      // Record activity event fail-safely
      if (transitionActivityType) {
        await activityService.recordActivity({
          workspaceId: meeting.workspaceId,
          actorId: userId,
          type: transitionActivityType,
          metadata: {
            meetingId: meeting._id,
            title: meeting.title,
            status: meeting.status,
            ...(transitionActivityType === 'meeting:started'
              ? { startedAt: meeting.startedAt }
              : {}),
            ...(transitionActivityType === 'meeting:ended'
              ? { endedAt: meeting.endedAt }
              : {}),
          },
        });
      }

      const populated = await Meeting.findById(meeting._id)
        .populate('createdBy', 'name email avatarUrl')
        .lean();

      return formatMeeting(populated, membership, userId);
    },

    async deleteMeeting(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      });

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      const { membership } = await assertActiveWorkspaceMember(
        meeting.workspaceId,
        userId,
      );

      const isHost = meeting.createdBy.equals(userId);
      const isOwnerOrAdmin =
        membership.role === 'owner' || membership.role === 'admin';

      if (!isHost && !isOwnerOrAdmin) {
        throw new ApiError(
          403,
          'FORBIDDEN',
          'Only workspace owners, admins, or the meeting host can delete this meeting',
        );
      }

      const now = new Date();
      meeting.deletedAt = now;
      await meeting.save();

      // Close open participant records if any
      await MeetingParticipant.updateMany(
        { meetingId: meeting._id, leftAt: null },
        { $set: { leftAt: now } },
      );

      emitToMeeting(meeting._id, 'meeting:ended', { meetingId: meeting._id });

      // Record activity event fail-safely
      await activityService.recordActivity({
        workspaceId: meeting.workspaceId,
        actorId: userId,
        type: 'meeting:deleted',
        metadata: {
          meetingId: meeting._id,
          title: meeting.title,
        },
      });

      return { message: 'Meeting deleted successfully' };
    },

    async listMeetingParticipants(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      });

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      await assertActiveWorkspaceMember(meeting.workspaceId, userId);

      const participants = await MeetingParticipant.find({ meetingId })
        .sort({ joinedAt: -1 })
        .populate('userId', 'name email avatarUrl')
        .lean();

      return participants.map(formatParticipant);
    },

    async joinMeeting(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      });

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      const { membership } = await assertActiveWorkspaceMember(
        meeting.workspaceId,
        userId,
      );

      if (meeting.status === 'ended') {
        throw new ApiError(400, 'MEETING_ENDED', 'Cannot join an ended meeting');
      }

      const isHost = meeting.createdBy.equals(userId);
      const isOwnerOrAdmin =
        membership.role === 'owner' || membership.role === 'admin';

      if (meeting.status === 'scheduled') {
        if (isHost || isOwnerOrAdmin) {
          meeting.status = 'live';
          meeting.startedAt = new Date();
          await meeting.save();

          await activityService.recordActivity({
            workspaceId: meeting.workspaceId,
            actorId: userId,
            type: 'meeting:started',
            metadata: {
              meetingId: meeting._id,
              title: meeting.title,
              status: meeting.status,
              startedAt: meeting.startedAt,
            },
          });
        } else {
          throw new ApiError(
            400,
            'MEETING_NOT_STARTED',
            'Meeting has not started yet',
          );
        }
      }

      // Duplicate-join protection: Check if user already has an active attendance record
      let participant = await MeetingParticipant.findOne({
        meetingId: meeting._id,
        userId,
        leftAt: null,
      }).populate('userId', 'name email avatarUrl');

      if (!participant) {
        const user = await User.findById(userId).lean();
        const created = await MeetingParticipant.create({
          meetingId: meeting._id,
          userId,
          displayName: user?.name || 'Participant',
          role: isHost ? 'host' : 'participant',
          joinedAt: new Date(),
          leftAt: null,
        });

        participant = await MeetingParticipant.findById(created._id)
          .populate('userId', 'name email avatarUrl')
          .lean();
      }

      const populated = await Meeting.findById(meeting._id)
        .populate('createdBy', 'name email avatarUrl')
        .lean();

      return {
        meeting: formatMeeting(populated, membership, userId),
        participant: formatParticipant(participant),
      };
    },

    async leaveMeeting(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      });

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      await assertActiveWorkspaceMember(meeting.workspaceId, userId);

      const now = new Date();
      await MeetingParticipant.updateMany(
        { meetingId: meeting._id, userId, leftAt: null },
        { $set: { leftAt: now } },
      );

      return { message: 'Left meeting successfully' };
    },

    async getMeetingArtifacts(meetingId, userId) {
      const meeting = await Meeting.findOne({
        _id: meetingId,
        deletedAt: null,
      })
        .populate('createdBy', 'name email avatarUrl')
        .lean();

      if (!meeting) {
        throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
      }

      const { membership } = await assertActiveWorkspaceMember(
        meeting.workspaceId,
        userId,
      );

      const meetingLinkFilter = {
        $or: [{ sourceMeetingId: meeting._id }, { linkedMeetingId: meeting._id }],
      };

      const [tasks, notes, files] = await Promise.all([
        Task.find({
          workspaceId: meeting.workspaceId,
          deletedAt: null,
          sourceMeetingId: meeting._id,
        })
          .sort({ updatedAt: -1, createdAt: -1 })
          .populate('createdBy', 'name email avatarUrl')
          .populate('updatedBy', 'name email avatarUrl')
          .populate('assigneeId', 'name email avatarUrl')
          .lean(),
        Note.find({
          workspaceId: meeting.workspaceId,
          deletedAt: null,
          ...meetingLinkFilter,
        })
          .sort({ updatedAt: -1, createdAt: -1 })
          .populate('createdBy', 'name email avatarUrl')
          .populate('updatedBy', 'name email avatarUrl')
          .lean(),
        FileRecord.find({
          workspaceId: meeting.workspaceId,
          deletedAt: null,
          ...meetingLinkFilter,
        })
          .sort({ createdAt: -1 })
          .populate('uploadedBy', '_id name email')
          .lean(),
      ]);

      return {
        meeting: formatMeeting(meeting, membership, userId),
        tasks: tasks.map(formatTask),
        notes: notes.map(formatNote),
        files: files.map(formatFileRecord),
      };
    },
  };
}

export const defaultMeetingService = createMeetingService();
