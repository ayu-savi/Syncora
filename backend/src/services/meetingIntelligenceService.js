import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { Meeting } from '../models/Meeting.js';
import { TranscriptSegment } from '../models/TranscriptSegment.js';
import { MeetingIntelligence } from '../models/MeetingIntelligence.js';
import { Task } from '../models/Task.js';
import { WorkspaceMember } from '../models/WorkspaceMember.js';
import { User } from '../models/User.js';
import { defaultAiProvider } from '../ai/aiProvider.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';
import { defaultNotificationService } from './notificationService.js';
import { formatTask } from './taskService.js';
import { emitToMeeting } from '../socket/socketService.js';

const ALLOWED_AUDIO_EXTENSIONS = new Set(['.webm', '.mp3', '.wav', '.m4a', '.ogg', '.mp4', '.mpeg']);

function isSupportedAudioFile(file) {
  if (!file || !file.buffer || file.buffer.length === 0) {
    return false;
  }
  const mime = String(file.mimetype || '').toLowerCase();
  if (mime.startsWith('audio/') || mime === 'video/webm' || mime === 'video/mp4' || mime === 'application/ogg') {
    return true;
  }
  const lowerName = String(file.originalname || '').toLowerCase();
  const extMatch = lowerName.match(/\.[a-z0-9]+$/);
  return Boolean(extMatch && ALLOWED_AUDIO_EXTENSIONS.has(extMatch[0]));
}

export function formatTranscriptSegment(segment) {
  return {
    _id: segment._id,
    meetingId: segment.meetingId,
    workspaceId: segment.workspaceId,
    speakerId: segment.speakerId || null,
    speakerName: segment.speakerName,
    text: segment.text,
    timestampMs: segment.timestampMs ?? 0,
    sequence: segment.sequence,
    source: segment.source || 'manual',
    createdAt: segment.createdAt,
  };
}

export function formatMeetingIntelligence(doc, meeting) {
  if (!doc) {
    return {
      meetingId: meeting._id,
      workspaceId: meeting.workspaceId,
      status: 'idle',
      summary: '',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      provider: '',
      model: '',
      errorMessage: '',
      generatedAt: null,
      updatedAt: null,
    };
  }

  return {
    _id: doc._id,
    meetingId: doc.meetingId,
    workspaceId: doc.workspaceId,
    status: doc.status || 'idle',
    summary: doc.summary || '',
    keyPoints: Array.isArray(doc.keyPoints) ? doc.keyPoints : [],
    decisions: Array.isArray(doc.decisions) ? doc.decisions : [],
    actionItems: Array.isArray(doc.actionItems) ? doc.actionItems : [],
    provider: doc.provider || '',
    model: doc.model || '',
    errorMessage: doc.errorMessage || '',
    generatedAt: doc.generatedAt || null,
    updatedAt: doc.updatedAt || null,
  };
}

export function createMeetingIntelligenceService(
  aiProvider = defaultAiProvider,
  activityService = defaultActivityService,
  notificationService = defaultNotificationService,
) {
  async function getAccessibleMeeting(meetingId, userId) {
    const meeting = await Meeting.findOne({
      _id: meetingId,
      deletedAt: null,
    });

    if (!meeting) {
      throw new ApiError(404, 'NOT_FOUND', 'Meeting was not found');
    }

    const { membership } = await assertActiveWorkspaceMember(meeting.workspaceId, userId);
    return { meeting, membership };
  }

  async function enrichIntelligenceWithMembers(workspaceId, formattedIntel) {
    if (!formattedIntel || !Array.isArray(formattedIntel.actionItems) || formattedIntel.actionItems.length === 0) {
      return formattedIntel;
    }

    const activeMembers = await WorkspaceMember.find({
      workspaceId,
      status: 'active',
      deletedAt: null,
    })
      .populate('userId', 'name email')
      .lean();

    const membersList = activeMembers
      .map((m) => ({
        userId: m.userId?._id ? String(m.userId._id) : String(m.userId),
        name: (m.userId?.name || '').trim().toLowerCase(),
        email: (m.userId?.email || '').trim().toLowerCase(),
      }))
      .filter((m) => m.name || m.email);

    const enrichedItems = formattedIntel.actionItems.map((item) => {
      const hint = (item.suggestedAssigneeName || '').trim().toLowerCase();
      let matchedUserId = null;
      if (hint) {
        const match =
          membersList.find((m) => m.name === hint || m.email === hint)
          || membersList.find((m) => m.name && (m.name.includes(hint) || hint.includes(m.name)));
        if (match) {
          matchedUserId = match.userId;
        }
      }
      return {
        ...item,
        suggestedAssigneeId: matchedUserId,
      };
    });

    return {
      ...formattedIntel,
      actionItems: enrichedItems,
    };
  }

  return {
    async listTranscriptSegments(meetingId, userId, query = {}) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      const page = Math.max(1, Number(query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
      const skip = (page - 1) * limit;

      const [segments, total] = await Promise.all([
        TranscriptSegment.find({ meetingId: meeting._id })
          .sort({ sequence: 1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        TranscriptSegment.countDocuments({ meetingId: meeting._id }),
      ]);

      const totalPages = Math.ceil(total / limit) || 1;

      return {
        transcriptEnabled: Boolean(meeting.transcriptEnabled),
        segments: segments.map(formatTranscriptSegment),
        pagination: {
          page,
          limit,
          total,
          totalPages,
        },
      };
    },

    async addTranscriptSegments(meetingId, userId, payload = {}) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      if (!meeting.transcriptEnabled) {
        throw new ApiError(
          403,
          'TRANSCRIPT_DISABLED',
          'Transcription is disabled for this meeting',
        );
      }

      const user = await User.findById(userId).select('name').lean();
      const defaultSpeakerName = user?.name || 'Participant';

      let normalizedInputs = [];

      if (payload.audioFile) {
        if (!isSupportedAudioFile(payload.audioFile)) {
          throw new ApiError(
            400,
            'INVALID_AUDIO_FILE',
            'Please upload a valid non-empty audio file (.webm, .mp3, .wav, .m4a, .ogg)',
          );
        }

        const transcription = await aiProvider.transcribeAudio({
          buffer: payload.audioFile.buffer,
          mimeType: payload.audioFile.mimetype,
          filename: payload.audioFile.originalname,
          language: payload.language,
          speakerName: payload.speakerName || defaultSpeakerName,
          timestampMs: payload.timestampMs ?? 0,
        });

        const transcribedSegments =
          Array.isArray(transcription.segments) && transcription.segments.length > 0
            ? transcription.segments
            : [
                {
                  speakerName: payload.speakerName || defaultSpeakerName,
                  text: transcription.text,
                  startMs: payload.timestampMs ?? 0,
                },
              ];

        normalizedInputs = transcribedSegments.map((seg) => ({
          speakerId: userId,
          speakerName: seg.speakerName || payload.speakerName || defaultSpeakerName,
          text: seg.text,
          timestampMs: seg.startMs ?? payload.timestampMs ?? 0,
          source: 'audio-upload',
        }));
      } else {
        const rawList = Array.isArray(payload.segments) ? payload.segments : [payload];
        normalizedInputs = rawList.map((seg) => ({
          speakerId: userId,
          speakerName: seg.speakerName || defaultSpeakerName,
          text: seg.text,
          timestampMs: seg.timestampMs ?? 0,
          source: seg.source || 'manual',
        }));
      }

      const latest = await TranscriptSegment.findOne({ meetingId: meeting._id })
        .sort({ sequence: -1 })
        .select('sequence')
        .lean();

      let nextSequence = (latest?.sequence || 0) + 1;

      const docsToInsert = normalizedInputs.map((item) => {
        const doc = {
          meetingId: meeting._id,
          workspaceId: meeting.workspaceId,
          speakerId: item.speakerId,
          speakerName: item.speakerName,
          text: item.text,
          timestampMs: item.timestampMs,
          sequence: nextSequence,
          source: item.source,
        };
        nextSequence += 1;
        return doc;
      });

      const created = await TranscriptSegment.insertMany(docsToInsert);
      const formatted = created.map((doc) => formatTranscriptSegment(doc.toObject ? doc.toObject() : doc));

      emitToMeeting(meeting._id, 'meeting:transcript-updated', {
        meetingId: meeting._id,
        segments: formatted,
      });

      return {
        segments: formatted,
      };
    },

    async getIntelligence(meetingId, userId) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      const doc = await MeetingIntelligence.findOne({ meetingId: meeting._id }).lean();
      const formatted = await enrichIntelligenceWithMembers(
        meeting.workspaceId,
        formatMeetingIntelligence(doc, meeting),
      );

      return {
        transcriptEnabled: Boolean(meeting.transcriptEnabled),
        summaryStatus: meeting.summaryStatus || 'pending',
        intelligence: formatted,
      };
    },

    async generateIntelligence(meetingId, userId) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      if (!meeting.transcriptEnabled) {
        throw new ApiError(
          403,
          'TRANSCRIPT_DISABLED',
          'AI intelligence is unavailable because transcription is disabled for this meeting',
        );
      }

      const segments = await TranscriptSegment.find({ meetingId: meeting._id })
        .sort({ sequence: 1 })
        .lean();

      if (segments.length === 0) {
        throw new ApiError(
          400,
          'EMPTY_TRANSCRIPT',
          'Add at least one transcript segment before generating AI intelligence',
        );
      }

      const existing = await MeetingIntelligence.findOne({ meetingId: meeting._id }).lean();

      const intelligenceDoc = await MeetingIntelligence.findOneAndUpdate(
        { meetingId: meeting._id },
        {
          $set: {
            workspaceId: meeting.workspaceId,
            status: 'processing',
            errorMessage: '',
            provider: aiProvider.name || 'mock',
            model: aiProvider.model || '',
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );

      meeting.summaryStatus = 'processing';
      await meeting.save();

      try {
        const analysis = await aiProvider.analyzeMeetingTranscript({
          meetingTitle: meeting.title,
          transcriptSegments: segments,
          existingDecisions: existing?.decisions || [],
        });

        const formattedActionItems = (analysis.actionItems || []).map((item) => ({
          itemId: crypto.randomUUID(),
          title: item.title,
          description: item.description || '',
          suggestedAssigneeName: item.suggestedAssigneeName || null,
          suggestedDueDate: item.suggestedDueDate || null,
          priority: item.priority || 'medium',
          status: 'pending',
          linkedTaskId: null,
        }));

        intelligenceDoc.status = 'ready';
        intelligenceDoc.summary = analysis.summary;
        intelligenceDoc.keyPoints = analysis.keyPoints || [];
        intelligenceDoc.decisions = analysis.decisions || [];
        intelligenceDoc.actionItems = formattedActionItems;
        intelligenceDoc.errorMessage = '';
        intelligenceDoc.provider = aiProvider.name || 'mock';
        intelligenceDoc.model = aiProvider.model || '';
        intelligenceDoc.generatedAt = new Date();
        await intelligenceDoc.save();

        meeting.summaryStatus = 'completed';
        await meeting.save();

        await activityService.recordActivity({
          workspaceId: meeting.workspaceId,
          actorId: userId,
          type: 'meeting:intelligence-generated',
          metadata: {
            meetingId: meeting._id,
            title: meeting.title,
            provider: intelligenceDoc.provider,
            decisionCount: intelligenceDoc.decisions.length,
            actionItemCount: formattedActionItems.length,
          },
        });

        const formatted = await enrichIntelligenceWithMembers(
          meeting.workspaceId,
          formatMeetingIntelligence(intelligenceDoc.toObject(), meeting),
        );

        emitToMeeting(meeting._id, 'meeting:intelligence-updated', {
          meetingId: meeting._id,
          summaryStatus: meeting.summaryStatus,
          intelligence: formatted,
        });

        const workspaceMembers = await WorkspaceMember.find({
          workspaceId: meeting.workspaceId,
          status: 'active',
          deletedAt: null,
        })
          .select('userId')
          .lean();

        await Promise.all(
          workspaceMembers.map((m) =>
            notificationService.createNotification({
              userId: m.userId,
              workspaceId: meeting.workspaceId,
              type: 'meeting:intelligence-generated',
              title: `AI insights ready for "${meeting.title}"`,
              body: `Summary, ${intelligenceDoc.decisions.length} decision(s), and ${formattedActionItems.length} action item(s) are ready for review.`,
              link: `/meetings/${meeting._id}`,
            }),
          ),
        );

        return {
          transcriptEnabled: Boolean(meeting.transcriptEnabled),
          summaryStatus: meeting.summaryStatus,
          intelligence: formatted,
        };
      } catch (err) {
        intelligenceDoc.status = 'failed';
        intelligenceDoc.errorMessage = err?.message || 'Failed to generate AI meeting intelligence';
        await intelligenceDoc.save();

        meeting.summaryStatus = 'failed';
        await meeting.save();

        emitToMeeting(meeting._id, 'meeting:intelligence-updated', {
          meetingId: meeting._id,
          summaryStatus: meeting.summaryStatus,
          intelligence: formatMeetingIntelligence(intelligenceDoc.toObject(), meeting),
        });

        if (err instanceof ApiError) {
          throw err;
        }
        throw new ApiError(
          502,
          'AI_GENERATION_FAILED',
          err?.message || 'Failed to generate AI meeting intelligence',
        );
      }
    },

    async approveActionItems(meetingId, userId, items = []) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      const intelligenceDoc = await MeetingIntelligence.findOne({ meetingId: meeting._id });
      if (!intelligenceDoc) {
        throw new ApiError(404, 'INTELLIGENCE_NOT_FOUND', 'Meeting intelligence has not been generated yet');
      }

      const itemMap = new Map(
        intelligenceDoc.actionItems.map((entry) => [String(entry.itemId), entry]),
      );

      const seenSubmissionIds = new Set();
      const normalizedEntries = [];

      for (const input of items) {
        const key = String(input.itemId);
        if (seenSubmissionIds.has(key)) {
          throw new ApiError(400, 'DUPLICATE_ACTION_ITEM', `Duplicate action item "${key}" in request`);
        }
        seenSubmissionIds.add(key);

        const existingItem = itemMap.get(key);
        if (!existingItem) {
          throw new ApiError(404, 'ACTION_ITEM_NOT_FOUND', `Action item "${key}" was not found`);
        }
        if (existingItem.status === 'approved' || existingItem.linkedTaskId) {
          throw new ApiError(
            409,
            'ACTION_ITEM_ALREADY_APPROVED',
            `Action item "${existingItem.title}" has already been converted to a task`,
          );
        }

        let parsedDueDate = null;
        if (input.dueDate) {
          const dt = new Date(input.dueDate);
          if (Number.isNaN(dt.getTime())) {
            throw new ApiError(400, 'INVALID_DUE_DATE', `Invalid due date "${input.dueDate}"`);
          }
          parsedDueDate = dt;
        }

        normalizedEntries.push({
          existingItem,
          title: input.title.trim(),
          description: (input.description ?? existingItem.description ?? '').trim(),
          priority: input.priority || existingItem.priority || 'medium',
          assigneeId: input.assigneeId || null,
          dueDate: parsedDueDate,
        });
      }

      const uniqueAssigneeIds = [
        ...new Set(normalizedEntries.map((e) => e.assigneeId).filter(Boolean).map(String)),
      ];
      if (uniqueAssigneeIds.length > 0) {
        const activeAssignees = await WorkspaceMember.find({
          workspaceId: meeting.workspaceId,
          userId: { $in: uniqueAssigneeIds },
          status: 'active',
          deletedAt: null,
        })
          .select('userId')
          .lean();

        const validIds = new Set(activeAssignees.map((m) => String(m.userId)));
        for (const candidateId of uniqueAssigneeIds) {
          if (!validIds.has(candidateId)) {
            throw new ApiError(
              400,
              'INVALID_ASSIGNEE',
              'Assigned user must be an active member of this workspace',
            );
          }
        }
      }

      const createdTasks = [];

      for (const entry of normalizedEntries) {
        const taskPriority = entry.priority === 'urgent' ? 'high' : entry.priority || 'medium';
        const taskDoc = await Task.create({
          workspaceId: meeting.workspaceId,
          title: entry.title,
          description: entry.description,
          status: 'todo',
          priority: taskPriority,
          assigneeId: entry.assigneeId,
          dueDate: entry.dueDate,
          source: 'ai-generated',
          sourceMeetingId: meeting._id,
          createdBy: userId,
          updatedBy: userId,
          deletedAt: null,
        });

        const populated = await Task.findById(taskDoc._id)
          .populate('createdBy', 'name email avatarUrl')
          .populate('updatedBy', 'name email avatarUrl')
          .populate('assigneeId', 'name email avatarUrl')
          .lean();

        const formattedTask = formatTask(populated);
        createdTasks.push(formattedTask);

        entry.existingItem.status = 'approved';
        entry.existingItem.linkedTaskId = taskDoc._id;
        entry.existingItem.title = entry.title;
        entry.existingItem.description = entry.description;
        entry.existingItem.priority = entry.priority;

        await activityService.recordActivity({
          workspaceId: meeting.workspaceId,
          actorId: userId,
          type: 'task:created',
          metadata: {
            taskId: taskDoc._id,
            title: taskDoc.title,
            status: taskDoc.status,
            priority: taskDoc.priority,
            source: 'ai-generated',
            sourceMeetingId: meeting._id,
          },
        });

        if (entry.assigneeId && String(entry.assigneeId) !== String(userId)) {
          await notificationService.createNotification({
            userId: entry.assigneeId,
            workspaceId: meeting.workspaceId,
            type: 'task:assigned',
            title: `Assigned AI action item: ${taskDoc.title}`,
            body: `From meeting "${meeting.title}"`,
            link: `/workspaces/${meeting.workspaceId}/tasks`,
          });
        }
      }

      await intelligenceDoc.save();

      const formattedIntel = await enrichIntelligenceWithMembers(
        meeting.workspaceId,
        formatMeetingIntelligence(intelligenceDoc.toObject(), meeting),
      );

      emitToMeeting(meeting._id, 'meeting:intelligence-updated', {
        meetingId: meeting._id,
        summaryStatus: meeting.summaryStatus,
        intelligence: formattedIntel,
      });

      return {
        tasks: createdTasks,
        intelligence: formattedIntel,
      };
    },

    async dismissActionItem(meetingId, itemId, userId) {
      const { meeting } = await getAccessibleMeeting(meetingId, userId);

      const intelligenceDoc = await MeetingIntelligence.findOne({ meetingId: meeting._id });
      if (!intelligenceDoc) {
        throw new ApiError(404, 'INTELLIGENCE_NOT_FOUND', 'Meeting intelligence has not been generated yet');
      }

      const targetItem = intelligenceDoc.actionItems.find(
        (entry) => String(entry.itemId) === String(itemId),
      );
      if (!targetItem) {
        throw new ApiError(404, 'ACTION_ITEM_NOT_FOUND', 'Action item was not found');
      }
      if (targetItem.status === 'approved' || targetItem.linkedTaskId) {
        throw new ApiError(
          409,
          'ACTION_ITEM_ALREADY_APPROVED',
          'Approved action items linked to a task cannot be dismissed',
        );
      }

      targetItem.status = 'dismissed';
      await intelligenceDoc.save();

      const formattedIntel = await enrichIntelligenceWithMembers(
        meeting.workspaceId,
        formatMeetingIntelligence(intelligenceDoc.toObject(), meeting),
      );

      emitToMeeting(meeting._id, 'meeting:intelligence-updated', {
        meetingId: meeting._id,
        summaryStatus: meeting.summaryStatus,
        intelligence: formattedIntel,
      });

      return {
        intelligence: formattedIntel,
      };
    },
  };
}

export const defaultMeetingIntelligenceService = createMeetingIntelligenceService();
