import { assertActiveWorkspaceMember } from '../services/workspaceAccess.js';
import { logger } from '../config/logger.js';
import { User } from '../models/User.js';
import { Meeting } from '../models/Meeting.js';
import { MeetingParticipant } from '../models/MeetingParticipant.js';
import {
  webrtcOfferSchema,
  webrtcAnswerSchema,
  webrtcIceCandidateSchema,
  webrtcScreenShareSchema,
} from '../validators/meetingValidator.js';

let ioInstance = null;

// Track whiteboard presence per socket: socketId -> { socketId, userId, name, email, color, workspaceId, whiteboardId, joinedAt }
const whiteboardPresence = new Map();

// Track workspace presence: workspaceId -> Map<userId, { userId, name, email, color, socketIds: Set<socketId> }>
const workspacePresence = new Map();

// Track workspaces joined by socket: socketId -> Set<workspaceId>
const socketWorkspaces = new Map();

// Track join subscription reference count per socket per workspace: socketId -> Map<workspaceId, number>
const socketWorkspaceJoins = new Map();

// Track meeting presence: meetingId -> Map<userId, { userId, name, email, role, color, joinedAt, socketIds: Set<socketId> }>
const meetingPresence = new Map();

// Track meetings joined by socket: socketId -> Set<meetingId>
const socketMeetings = new Map();

// Track active screen sharer per meeting: meetingId -> { meetingId, userId, name, socketId, startedAt }
const meetingScreenSharers = new Map();

const COLLABORATOR_COLORS = [
  '#2563eb', // blue
  '#16a34a', // green
  '#dc2626', // red
  '#7c3aed', // purple
  '#d97706', // amber
  '#0891b2', // cyan
  '#db2777', // pink
  '#ea580c', // orange
];

function getCollaboratorColor(userId) {
  if (!userId) return COLLABORATOR_COLORS[0];
  const str = String(userId);
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
  }
  return COLLABORATOR_COLORS[Math.abs(hash) % COLLABORATOR_COLORS.length];
}

export function setSocketServer(io) {
  ioInstance = io;
}

export function getSocketServer() {
  return ioInstance;
}

export function emitToWorkspace(workspaceId, event, data) {
  if (ioInstance) {
    ioInstance.to(`workspace:${workspaceId}`).emit(event, data);
  }
}

export function emitToWhiteboard(workspaceId, event, data) {
  if (ioInstance) {
    ioInstance.to(`whiteboard:${workspaceId}`).emit(event, data);
  }
}

export function emitToMeeting(meetingId, event, data) {
  if (event === 'meeting:ended' && meetingId) {
    meetingScreenSharers.delete(String(meetingId));
  }
  if (ioInstance) {
    ioInstance.to(`meeting:${meetingId}`).emit(event, data);
  }
}

export function getMeetingScreenSharer(meetingId) {
  if (!meetingId) return null;
  const sharer = meetingScreenSharers.get(String(meetingId));
  if (!sharer) return null;
  return {
    userId: sharer.userId,
    name: sharer.name,
    startedAt: sharer.startedAt,
  };
}

export function emitToUser(userId, event, data) {
  if (ioInstance) {
    ioInstance.to(`user:${userId}`).emit(event, data);
  }
}

export function getWhiteboardPresence(workspaceId) {
  return Array.from(whiteboardPresence.values()).filter((c) => c.workspaceId === workspaceId);
}

export function clearWhiteboardPresence() {
  whiteboardPresence.clear();
}

export function getWorkspacePresence(workspaceId) {
  if (!workspaceId) return [];
  const usersMap = workspacePresence.get(String(workspaceId));
  if (!usersMap) return [];
  return Array.from(usersMap.values())
    .map((entry) => ({
      userId: entry.userId,
      _id: entry.userId,
      name: entry.name,
      email: entry.email,
      color: entry.color,
    }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

export function clearWorkspacePresence() {
  workspacePresence.clear();
  socketWorkspaces.clear();
  socketWorkspaceJoins.clear();
}

export function getMeetingPresence(meetingId) {
  if (!meetingId) return [];
  const usersMap = meetingPresence.get(String(meetingId));
  if (!usersMap) return [];
  return Array.from(usersMap.values())
    .map((entry) => ({
      userId: entry.userId,
      _id: entry.userId,
      name: entry.name,
      email: entry.email,
      role: entry.role,
      color: entry.color,
      joinedAt: entry.joinedAt,
    }))
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

export function clearMeetingPresence() {
  meetingPresence.clear();
  socketMeetings.clear();
  meetingScreenSharers.clear();
}

export { meetingPresence, socketMeetings, meetingScreenSharers };

export function registerSocketHandlers(io, messageServiceGetter, whiteboardServiceGetter) {
  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    logger.debug({ userId, socketId: socket.id }, 'Socket client connected');

    // Join personal user room for direct notifications
    socket.join(`user:${userId}`);

    socket.on('workspace:join', async (payload, callback) => {
      try {
        const rawWorkspaceId = payload?.workspaceId;
        if (!rawWorkspaceId) {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'Workspace ID required' });
          }
          return;
        }

        const workspaceId = String(rawWorkspaceId);
        await assertActiveWorkspaceMember(workspaceId, userId);
        socket.join(`workspace:${workspaceId}`);

        // Update socket's joined workspaces
        let wsSet = socketWorkspaces.get(socket.id);
        if (!wsSet) {
          wsSet = new Set();
          socketWorkspaces.set(socket.id, wsSet);
        }
        wsSet.add(workspaceId);

        // Update join ref count per socket per workspace
        let joinsMap = socketWorkspaceJoins.get(socket.id);
        if (!joinsMap) {
          joinsMap = new Map();
          socketWorkspaceJoins.set(socket.id, joinsMap);
        }
        joinsMap.set(workspaceId, (joinsMap.get(workspaceId) || 0) + 1);

        // Update workspace presence
        let usersMap = workspacePresence.get(workspaceId);
        if (!usersMap) {
          usersMap = new Map();
          workspacePresence.set(workspaceId, usersMap);
        }

        let userEntry = usersMap.get(String(userId));
        if (!userEntry) {
          let userName = 'Member';
          let userEmail = '';
          try {
            const userDoc = await User.findById(userId).select('name email').lean();
            if (userDoc) {
              userName = userDoc.name || userName;
              userEmail = userDoc.email || userEmail;
            }
          } catch {
            // Fallback if lookup fails
          }

          userEntry = {
            userId: String(userId),
            _id: String(userId),
            name: userName,
            email: userEmail,
            color: getCollaboratorColor(userId),
            socketIds: new Set([socket.id]),
          };
          usersMap.set(String(userId), userEntry);
        } else {
          userEntry.socketIds.add(socket.id);
        }

        const currentMembers = getWorkspacePresence(workspaceId);

        // Broadcast presence update to the workspace room
        if (ioInstance) {
          ioInstance.to(`workspace:${workspaceId}`).emit('workspace:presence', {
            workspaceId,
            members: currentMembers,
          });
        }

        if (typeof callback === 'function') {
          callback({
            success: true,
            workspaceId,
            members: currentMembers,
          });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ success: false, error: error.message || 'Access denied' });
        }
      }
    });

    socket.on('workspace:leave', (payload, callback) => {
      const rawWorkspaceId = payload?.workspaceId;
      if (rawWorkspaceId) {
        const workspaceId = String(rawWorkspaceId);
        const joinsMap = socketWorkspaceJoins.get(socket.id);
        const currentCount = joinsMap ? (joinsMap.get(workspaceId) || 1) - 1 : 0;

        if (currentCount <= 0 || payload?.force === true) {
          if (joinsMap) {
            joinsMap.delete(workspaceId);
            if (joinsMap.size === 0) {
              socketWorkspaceJoins.delete(socket.id);
            }
          }

          socket.leave(`workspace:${workspaceId}`);

          const wsSet = socketWorkspaces.get(socket.id);
          if (wsSet) {
            wsSet.delete(workspaceId);
            if (wsSet.size === 0) {
              socketWorkspaces.delete(socket.id);
            }
          }

          const usersMap = workspacePresence.get(workspaceId);
          if (usersMap) {
            const userEntry = usersMap.get(String(userId));
            if (userEntry) {
              userEntry.socketIds.delete(socket.id);
              if (userEntry.socketIds.size === 0) {
                usersMap.delete(String(userId));
                if (usersMap.size === 0) {
                  workspacePresence.delete(workspaceId);
                }
              }
            }
          }

          const currentMembers = getWorkspacePresence(workspaceId);
          if (ioInstance) {
            ioInstance.to(`workspace:${workspaceId}`).emit('workspace:presence', {
              workspaceId,
              members: currentMembers,
            });
          }
        } else {
          joinsMap.set(workspaceId, currentCount);
        }
      }

      if (typeof callback === 'function') {
        callback({ success: true, workspaceId: payload?.workspaceId });
      }
    });

    socket.on('workspace:message', async (payload, callback) => {
      try {
        const { workspaceId, content, channel, metadata } = payload || {};
        if (!workspaceId || !content) {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'workspaceId and content are required' });
          }
          return;
        }

        const messageService = messageServiceGetter();
        const savedMessage = await messageService.createMessage(workspaceId, userId, {
          content,
          channel,
          metadata,
        });

        if (typeof callback === 'function') {
          callback({ success: true, message: savedMessage });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ success: false, error: error.message || 'Failed to send message' });
        }
      }
    });

    // --- Whiteboard Collaboration Handlers ---

    socket.on('whiteboard:join', async (payload, callback) => {
      try {
        const { workspaceId, whiteboardId } = payload || {};
        if (!workspaceId) {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'Workspace ID required' });
          }
          return;
        }

        await assertActiveWorkspaceMember(workspaceId, userId);

        let userName = 'Collaborator';
        let userEmail = '';
        try {
          const userDoc = await User.findById(userId).select('name email').lean();
          if (userDoc) {
            userName = userDoc.name || userName;
            userEmail = userDoc.email || userEmail;
          }
        } catch {
          // Keep default if user lookup fails
        }

        const room = `whiteboard:${workspaceId}`;
        socket.join(room);

        const collaborator = {
          socketId: socket.id,
          userId,
          name: userName,
          email: userEmail,
          color: getCollaboratorColor(userId),
          workspaceId,
          whiteboardId: whiteboardId || null,
          joinedAt: new Date().toISOString(),
        };

        whiteboardPresence.set(socket.id, collaborator);

        // Notify other peers in this whiteboard room
        socket.to(room).emit('whiteboard:user-joined', collaborator);

        // Return existing collaborators currently in this room to the joining user
        const existingCollaborators = Array.from(whiteboardPresence.values())
          .filter((c) => c.workspaceId === workspaceId && c.socketId !== socket.id);

        if (typeof callback === 'function') {
          callback({
            success: true,
            workspaceId,
            collaborators: existingCollaborators,
            self: collaborator,
          });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ success: false, error: error.message || 'Access denied to whiteboard' });
        }
      }
    });

    socket.on('whiteboard:leave', (payload, callback) => {
      const workspaceId = payload?.workspaceId;
      if (workspaceId) {
        socket.leave(`whiteboard:${workspaceId}`);
      }
      const presence = whiteboardPresence.get(socket.id);
      if (presence) {
        whiteboardPresence.delete(socket.id);
        socket.to(`whiteboard:${presence.workspaceId}`).emit('whiteboard:user-left', {
          socketId: socket.id,
          userId: presence.userId,
        });
      }

      if (typeof callback === 'function') {
        callback({ success: true });
      }
    });

    const getAuthorizedWhiteboardPresence = (workspaceId) => {
      if (!workspaceId) return null;
      const wsId = String(workspaceId);
      const presence = whiteboardPresence.get(socket.id);
      if (!presence || String(presence.workspaceId) !== wsId) {
        return null;
      }
      if (socket.rooms && !socket.rooms.has(`whiteboard:${wsId}`)) {
        return null;
      }
      return presence;
    };

    socket.on('whiteboard:cursor', (payload) => {
      const { workspaceId, x, y } = payload || {};
      if (!workspaceId || x === undefined || y === undefined) return;

      const presence = getAuthorizedWhiteboardPresence(workspaceId);
      if (!presence) return;

      socket.to(`whiteboard:${workspaceId}`).emit('whiteboard:cursor', {
        socketId: socket.id,
        userId: presence.userId || userId,
        name: presence.name || 'Collaborator',
        color: presence.color || getCollaboratorColor(userId),
        x,
        y,
      });
    });

    socket.on('whiteboard:draw-live', (payload) => {
      const { workspaceId, element } = payload || {};
      if (!workspaceId || !element) return;

      const presence = getAuthorizedWhiteboardPresence(workspaceId);
      if (!presence) return;

      socket.to(`whiteboard:${workspaceId}`).emit('whiteboard:draw-live', {
        socketId: socket.id,
        userId: presence.userId || userId,
        element,
      });
    });

    socket.on('whiteboard:element-update', (payload, callback) => {
      const { workspaceId, whiteboardId, element, elements, action, version } = payload || {};
      if (!workspaceId) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Workspace ID required' });
        }
        return;
      }

      const presence = getAuthorizedWhiteboardPresence(workspaceId);
      if (!presence) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'You are not in this whiteboard room' });
        }
        return;
      }

      socket.to(`whiteboard:${workspaceId}`).emit('whiteboard:element-update', {
        socketId: socket.id,
        userId: presence.userId || userId,
        element,
        elements,
        action: action || 'update',
        version,
      });

      if (typeof callback === 'function') {
        callback({ success: true });
      }
    });

    socket.on('whiteboard:clear', (payload, callback) => {
      const { workspaceId } = payload || {};
      if (!workspaceId) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'Workspace ID required' });
        }
        return;
      }

      const presence = getAuthorizedWhiteboardPresence(workspaceId);
      if (!presence) {
        if (typeof callback === 'function') {
          callback({ success: false, error: 'You are not in this whiteboard room' });
        }
        return;
      }

      socket.to(`whiteboard:${workspaceId}`).emit('whiteboard:clear', {
        socketId: socket.id,
        userId: presence.userId || userId,
      });

      if (typeof callback === 'function') {
        callback({ success: true });
      }
    });

    // --- Meeting Room Handlers (Phase 5.2A Foundation) ---

    socket.on('meeting:join', async (payload, callback) => {
      try {
        const rawMeetingId = payload?.meetingId;
        if (!rawMeetingId) {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'Meeting ID required' });
          }
          return;
        }

        const meetingId = String(rawMeetingId);
        const meeting = await Meeting.findOne({ _id: meetingId, deletedAt: null });
        if (!meeting) {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'Meeting not found' });
          }
          return;
        }

        const { membership } = await assertActiveWorkspaceMember(meeting.workspaceId, userId);

        if (meeting.status === 'ended') {
          if (typeof callback === 'function') {
            callback({ success: false, error: 'Meeting has ended' });
          }
          return;
        }

        const isHost = meeting.createdBy.equals(userId);
        const isOwnerOrAdmin = membership.role === 'owner' || membership.role === 'admin';

        // Auto-start scheduled meeting if host or admin joins
        if (meeting.status === 'scheduled') {
          if (isHost || isOwnerOrAdmin) {
            meeting.status = 'live';
            meeting.startedAt = new Date();
            await meeting.save();
          } else {
            if (typeof callback === 'function') {
              callback({ success: false, error: 'Meeting has not started yet' });
            }
            return;
          }
        }

        socket.join(`meeting:${meetingId}`);

        let mSet = socketMeetings.get(socket.id);
        if (!mSet) {
          mSet = new Set();
          socketMeetings.set(socket.id, mSet);
        }
        mSet.add(meetingId);

        let usersMap = meetingPresence.get(meetingId);
        if (!usersMap) {
          usersMap = new Map();
          meetingPresence.set(meetingId, usersMap);
        }

        let userName = 'Participant';
        let userEmail = '';
        try {
          const userDoc = await User.findById(userId).select('name email').lean();
          if (userDoc) {
            userName = userDoc.name || userName;
            userEmail = userDoc.email || userEmail;
          }
        } catch {}

        // Ensure database attendance record exists with leftAt: null (duplicate-join protection)
        let activeParticipant = await MeetingParticipant.findOne({
          meetingId,
          userId,
          leftAt: null,
        });

        if (!activeParticipant) {
          activeParticipant = await MeetingParticipant.create({
            meetingId,
            userId,
            displayName: userName,
            role: isHost ? 'host' : 'participant',
            joinedAt: new Date(),
            leftAt: null,
          });
        }

        let userEntry = usersMap.get(String(userId));
        if (!userEntry) {
          userEntry = {
            userId: String(userId),
            _id: String(userId),
            name: userName,
            email: userEmail,
            role: activeParticipant.role,
            color: getCollaboratorColor(userId),
            joinedAt: activeParticipant.joinedAt.toISOString(),
            socketIds: new Set([socket.id]),
          };
          usersMap.set(String(userId), userEntry);
        } else {
          userEntry.socketIds.add(socket.id);
        }

        const currentParticipants = getMeetingPresence(meetingId);
        const currentScreenSharer = getMeetingScreenSharer(meetingId);

        // Broadcast presence update to the meeting room
        if (ioInstance) {
          ioInstance.to(`meeting:${meetingId}`).emit('meeting:presence', {
            meetingId,
            participants: currentParticipants,
          });
          socket.to(`meeting:${meetingId}`).emit('webrtc:peer-joined', {
            meetingId,
            userId: String(userId),
            role: userEntry.role,
            displayName: userEntry.name,
          });
          if (currentScreenSharer && currentScreenSharer.userId !== String(userId)) {
            socket.emit('webrtc:screen-share-started', {
              meetingId,
              ...currentScreenSharer,
            });
          }
        }

        if (typeof callback === 'function') {
          callback({
            success: true,
            meetingId,
            participants: currentParticipants,
            self: userEntry,
            screenSharer: currentScreenSharer,
          });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ success: false, error: error.message || 'Access denied' });
        }
      }
    });

    function releaseScreenShareForSocket(meetingId, userCompletelyLeft) {
      const activeSharer = meetingScreenSharers.get(meetingId);
      if (
        activeSharer &&
        (activeSharer.socketId === socket.id ||
          (userCompletelyLeft && activeSharer.userId === String(userId)))
      ) {
        meetingScreenSharers.delete(meetingId);
        if (ioInstance) {
          ioInstance.to(`meeting:${meetingId}`).emit('webrtc:screen-share-stopped', {
            meetingId,
            userId: activeSharer.userId,
          });
        }
      }
    }

    socket.on('meeting:leave', async (payload, callback) => {
      const rawMeetingId = payload?.meetingId;
      if (rawMeetingId) {
        const meetingId = String(rawMeetingId);
        socket.leave(`meeting:${meetingId}`);

        const mSet = socketMeetings.get(socket.id);
        if (mSet) {
          mSet.delete(meetingId);
          if (mSet.size === 0) {
            socketMeetings.delete(socket.id);
          }
        }

        const usersMap = meetingPresence.get(meetingId);
        let userCompletelyLeft = false;
        if (usersMap) {
          const userEntry = usersMap.get(String(userId));
          if (userEntry) {
            userEntry.socketIds.delete(socket.id);
            if (userEntry.socketIds.size === 0) {
              userCompletelyLeft = true;
              usersMap.delete(String(userId));
              if (usersMap.size === 0) {
                meetingPresence.delete(meetingId);
              }

              // Close active attendance record in database
              try {
                await MeetingParticipant.updateMany(
                  { meetingId, userId, leftAt: null },
                  { $set: { leftAt: new Date() } },
                );
              } catch {}

              const currentParticipants = getMeetingPresence(meetingId);
              if (ioInstance) {
                ioInstance.to(`meeting:${meetingId}`).emit('meeting:presence', {
                  meetingId,
                  participants: currentParticipants,
                });
                ioInstance.to(`meeting:${meetingId}`).emit('webrtc:peer-left', {
                  meetingId,
                  userId: String(userId),
                });
              }
            }
          }
        }

        releaseScreenShareForSocket(meetingId, userCompletelyLeft);
      }

      if (typeof callback === 'function') {
        callback({ success: true, meetingId: payload?.meetingId });
      }
    });

    // --- WebRTC Peer Signaling Handlers (Phase 5.2B) ---

    function validateSignalingPreconditions(rawMeetingId, rawTargetUserId) {
      if (!userId) {
        return { valid: false, error: 'Unauthorized socket', code: 'UNAUTHORIZED' };
      }
      if (!rawMeetingId || typeof rawMeetingId !== 'string') {
        return { valid: false, error: 'Valid meeting ID is required', code: 'INVALID_MEETING_ID' };
      }
      if (!rawTargetUserId || typeof rawTargetUserId !== 'string') {
        return { valid: false, error: 'Valid target user ID is required', code: 'INVALID_TARGET_USER_ID' };
      }

      const meetingId = String(rawMeetingId);
      const targetUserId = String(rawTargetUserId);

      if (targetUserId === String(userId)) {
        return { valid: false, error: 'Cannot send signaling messages to self', code: 'SELF_SIGNALING_DISALLOWED' };
      }

      const mSet = socketMeetings.get(socket.id);
      if (!mSet || !mSet.has(meetingId)) {
        return { valid: false, error: 'You are not in this meeting', code: 'NOT_IN_MEETING' };
      }

      const usersMap = meetingPresence.get(meetingId);
      if (!usersMap || !usersMap.has(String(userId))) {
        return { valid: false, error: 'Caller not active in meeting presence', code: 'CALLER_NOT_ACTIVE' };
      }

      const targetEntry = usersMap.get(targetUserId);
      if (!targetEntry || !targetEntry.socketIds || targetEntry.socketIds.size === 0) {
        return { valid: false, error: 'Target user is not active in this meeting', code: 'TARGET_NOT_ACTIVE' };
      }

      return { valid: true, meetingId, targetUserId, targetSocketIds: Array.from(targetEntry.socketIds) };
    }

    socket.on('webrtc:offer', (payload, callback) => {
      try {
        const parsed = webrtcOfferSchema.safeParse(payload);
        if (!parsed.success) {
          const message = parsed.error.issues?.[0]?.message || 'Invalid offer payload';
          if (typeof callback === 'function') {
            callback({ success: false, error: message, code: 'VALIDATION_ERROR' });
          }
          return;
        }

        const { meetingId, targetUserId, offer } = parsed.data;
        const check = validateSignalingPreconditions(meetingId, targetUserId);
        if (!check.valid) {
          if (typeof callback === 'function') {
            callback({ success: false, error: check.error, code: check.code });
          }
          return;
        }

        for (const targetSocketId of check.targetSocketIds) {
          ioInstance.to(targetSocketId).emit('webrtc:offer', {
            meetingId,
            senderUserId: String(userId),
            offer,
          });
        }

        if (typeof callback === 'function') {
          callback({ success: true, targetUserId });
        }
      } catch (err) {
        if (typeof callback === 'function') {
          callback({ success: false, error: err.message || 'Failed to process offer', code: 'SIGNALING_ERROR' });
        }
      }
    });

    socket.on('webrtc:answer', (payload, callback) => {
      try {
        const parsed = webrtcAnswerSchema.safeParse(payload);
        if (!parsed.success) {
          const message = parsed.error.issues?.[0]?.message || 'Invalid answer payload';
          if (typeof callback === 'function') {
            callback({ success: false, error: message, code: 'VALIDATION_ERROR' });
          }
          return;
        }

        const { meetingId, targetUserId, answer } = parsed.data;
        const check = validateSignalingPreconditions(meetingId, targetUserId);
        if (!check.valid) {
          if (typeof callback === 'function') {
            callback({ success: false, error: check.error, code: check.code });
          }
          return;
        }

        for (const targetSocketId of check.targetSocketIds) {
          ioInstance.to(targetSocketId).emit('webrtc:answer', {
            meetingId,
            senderUserId: String(userId),
            answer,
          });
        }

        if (typeof callback === 'function') {
          callback({ success: true, targetUserId });
        }
      } catch (err) {
        if (typeof callback === 'function') {
          callback({ success: false, error: err.message || 'Failed to process answer', code: 'SIGNALING_ERROR' });
        }
      }
    });

    socket.on('webrtc:ice-candidate', (payload, callback) => {
      try {
        const parsed = webrtcIceCandidateSchema.safeParse(payload);
        if (!parsed.success) {
          const message = parsed.error.issues?.[0]?.message || 'Invalid ICE candidate payload';
          if (typeof callback === 'function') {
            callback({ success: false, error: message, code: 'VALIDATION_ERROR' });
          }
          return;
        }

        const { meetingId, targetUserId, candidate } = parsed.data;
        const check = validateSignalingPreconditions(meetingId, targetUserId);
        if (!check.valid) {
          if (typeof callback === 'function') {
            callback({ success: false, error: check.error, code: check.code });
          }
          return;
        }

        for (const targetSocketId of check.targetSocketIds) {
          ioInstance.to(targetSocketId).emit('webrtc:ice-candidate', {
            meetingId,
            senderUserId: String(userId),
            candidate,
          });
        }

        if (typeof callback === 'function') {
          callback({ success: true, targetUserId });
        }
      } catch (err) {
        if (typeof callback === 'function') {
          callback({ success: false, error: err.message || 'Failed to process candidate', code: 'SIGNALING_ERROR' });
        }
      }
    });

    function validateParticipantPreconditions(rawMeetingId) {
      if (!userId) {
        return { valid: false, error: 'Unauthorized socket', code: 'UNAUTHORIZED' };
      }
      if (!rawMeetingId || typeof rawMeetingId !== 'string') {
        return { valid: false, error: 'Valid meeting ID is required', code: 'INVALID_MEETING_ID' };
      }
      const meetingId = String(rawMeetingId);
      const mSet = socketMeetings.get(socket.id);
      if (!mSet || !mSet.has(meetingId)) {
        return { valid: false, error: 'You are not in this meeting', code: 'NOT_IN_MEETING' };
      }
      const usersMap = meetingPresence.get(meetingId);
      const callerEntry = usersMap?.get(String(userId));
      if (!callerEntry) {
        return { valid: false, error: 'Caller not active in meeting presence', code: 'CALLER_NOT_ACTIVE' };
      }
      return { valid: true, meetingId, callerEntry };
    }

    socket.on('webrtc:screen-share-started', (payload, callback) => {
      try {
        const parsed = webrtcScreenShareSchema.safeParse(payload);
        if (!parsed.success) {
          const message = parsed.error.issues?.[0]?.message || 'Invalid screen share payload';
          if (typeof callback === 'function') {
            callback({ success: false, error: message, code: 'VALIDATION_ERROR' });
          }
          return;
        }

        const { meetingId } = parsed.data;
        const check = validateParticipantPreconditions(meetingId);
        if (!check.valid) {
          if (typeof callback === 'function') {
            callback({ success: false, error: check.error, code: check.code });
          }
          return;
        }

        const previous = meetingScreenSharers.get(meetingId);
        if (previous && previous.userId !== String(userId) && ioInstance) {
          ioInstance.to(`meeting:${meetingId}`).emit('webrtc:screen-share-stopped', {
            meetingId,
            userId: previous.userId,
          });
        }

        const sharerInfo = {
          meetingId,
          userId: String(userId),
          name: check.callerEntry.name || 'Participant',
          socketId: socket.id,
          startedAt: new Date().toISOString(),
        };
        meetingScreenSharers.set(meetingId, sharerInfo);

        const publicSharer = {
          meetingId,
          userId: sharerInfo.userId,
          name: sharerInfo.name,
          startedAt: sharerInfo.startedAt,
        };

        if (ioInstance) {
          ioInstance.to(`meeting:${meetingId}`).emit('webrtc:screen-share-started', publicSharer);
        }

        if (typeof callback === 'function') {
          callback({ success: true, screenSharer: publicSharer });
        }
      } catch (err) {
        if (typeof callback === 'function') {
          callback({ success: false, error: err.message || 'Failed to start screen share', code: 'SIGNALING_ERROR' });
        }
      }
    });

    socket.on('webrtc:screen-share-stopped', (payload, callback) => {
      try {
        const parsed = webrtcScreenShareSchema.safeParse(payload);
        if (!parsed.success) {
          const message = parsed.error.issues?.[0]?.message || 'Invalid screen share payload';
          if (typeof callback === 'function') {
            callback({ success: false, error: message, code: 'VALIDATION_ERROR' });
          }
          return;
        }

        const { meetingId } = parsed.data;
        const check = validateParticipantPreconditions(meetingId);
        if (!check.valid) {
          if (typeof callback === 'function') {
            callback({ success: false, error: check.error, code: check.code });
          }
          return;
        }

        const activeSharer = meetingScreenSharers.get(meetingId);
        if (activeSharer && activeSharer.userId === String(userId)) {
          meetingScreenSharers.delete(meetingId);
          if (ioInstance) {
            ioInstance.to(`meeting:${meetingId}`).emit('webrtc:screen-share-stopped', {
              meetingId,
              userId: String(userId),
            });
          }
        }

        if (typeof callback === 'function') {
          callback({ success: true, meetingId });
        }
      } catch (err) {
        if (typeof callback === 'function') {
          callback({ success: false, error: err.message || 'Failed to stop screen share', code: 'SIGNALING_ERROR' });
        }
      }
    });

    socket.on('disconnect', () => {
      logger.debug({ userId, socketId: socket.id }, 'Socket client disconnected');

      // 1. Workspace presence cleanup
      const joinedWorkspaces = socketWorkspaces.get(socket.id);
      if (joinedWorkspaces) {
        for (const workspaceId of joinedWorkspaces) {
          const usersMap = workspacePresence.get(workspaceId);
          if (usersMap) {
            const userEntry = usersMap.get(String(userId));
            if (userEntry) {
              userEntry.socketIds.delete(socket.id);
              if (userEntry.socketIds.size === 0) {
                usersMap.delete(String(userId));
                if (usersMap.size === 0) {
                  workspacePresence.delete(workspaceId);
                }
                const currentMembers = getWorkspacePresence(workspaceId);
                if (ioInstance) {
                  ioInstance.to(`workspace:${workspaceId}`).emit('workspace:presence', {
                    workspaceId,
                    members: currentMembers,
                  });
                }
              }
            }
          }
        }
        socketWorkspaces.delete(socket.id);
      }
      socketWorkspaceJoins.delete(socket.id);

      // 2. Whiteboard presence cleanup
      const presence = whiteboardPresence.get(socket.id);
      if (presence) {
        whiteboardPresence.delete(socket.id);
        socket.to(`whiteboard:${presence.workspaceId}`).emit('whiteboard:user-left', {
          socketId: socket.id,
          userId: presence.userId,
        });
      }

      // 3. Meeting presence cleanup
      const joinedMeetings = socketMeetings.get(socket.id);
      if (joinedMeetings) {
        for (const meetingId of joinedMeetings) {
          const usersMap = meetingPresence.get(meetingId);
          let userCompletelyLeft = false;
          if (usersMap) {
            const userEntry = usersMap.get(String(userId));
            if (userEntry) {
              userEntry.socketIds.delete(socket.id);
              if (userEntry.socketIds.size === 0) {
                userCompletelyLeft = true;
                usersMap.delete(String(userId));
                if (usersMap.size === 0) {
                  meetingPresence.delete(meetingId);
                }

                // Close database attendance record
                MeetingParticipant.updateMany(
                  { meetingId, userId, leftAt: null },
                  { $set: { leftAt: new Date() } },
                ).catch(() => {});

                const currentParticipants = getMeetingPresence(meetingId);
                if (ioInstance) {
                  ioInstance.to(`meeting:${meetingId}`).emit('meeting:presence', {
                    meetingId,
                    participants: currentParticipants,
                  });
                  ioInstance.to(`meeting:${meetingId}`).emit('webrtc:peer-left', {
                    meetingId,
                    userId: String(userId),
                  });
                }
              }
            }
          }

          releaseScreenShareForSocket(meetingId, userCompletelyLeft);
        }
        socketMeetings.delete(socket.id);
      }
    });
  });
}
