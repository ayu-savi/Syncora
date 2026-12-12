import mongoose from 'mongoose';
import { ApiError } from '../utils/ApiError.js';
import { FileRecord } from '../models/FileRecord.js';
import { Meeting } from '../models/Meeting.js';
import { Note } from '../models/Note.js';
import { Task } from '../models/Task.js';
import { User } from '../models/User.js';
import { Workspace } from '../models/Workspace.js';
import { WorkspaceMember } from '../models/WorkspaceMember.js';
import { getStorageProvider } from '../lib/storage/storageService.js';
import { defaultActivityService } from './activityService.js';
import { defaultNotificationService } from './notificationService.js';

function workspaceSlug(name, id) {
  const namePart = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 95);

  return `${namePart || 'workspace'}-${id.toString()}`;
}

function workspaceNotFound() {
  return new ApiError(404, 'NOT_FOUND', 'Workspace was not found');
}

function memberNotFound() {
  return new ApiError(404, 'NOT_FOUND', 'Workspace member was not found');
}

function formatMember(member) {
  const user = member.userId;
  return {
    _id: member._id,
    workspaceId: member.workspaceId,
    userId: user?._id || user,
    user: user && typeof user === 'object' && user.name ? {
      _id: user._id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl,
    } : undefined,
    role: member.role,
    status: member.status,
    joinedAt: member.joinedAt,
    createdAt: member.createdAt,
    updatedAt: member.updatedAt,
  };
}

export function createWorkspaceService(
  activityService = defaultActivityService,
  notificationService = defaultNotificationService,
) {
  async function assertActiveMember(workspaceId, userId) {
    const workspace = await Workspace.findOne({ _id: workspaceId, deletedAt: null });
    if (!workspace) {
      throw workspaceNotFound();
    }

    const membership = await WorkspaceMember.findOne({
      workspaceId,
      userId,
      status: 'active',
      deletedAt: null,
    });
    if (!membership) {
      throw workspaceNotFound();
    }

    return { workspace, membership };
  }

  return {
    async create({ name, description }, userId) {
      const workspace = new Workspace({
        _id: new mongoose.Types.ObjectId(),
        name,
        description,
        deletedAt: null,
      });
      workspace.slug = workspaceSlug(workspace.name, workspace._id);
      await workspace.save();

      try {
        await WorkspaceMember.create({
          workspaceId: workspace._id,
          userId,
          role: 'owner',
          status: 'active',
          deletedAt: null,
        });
      } catch (error) {
        await Workspace.deleteOne({ _id: workspace._id });
        throw error;
      }

      await activityService.recordActivity({
        workspaceId: workspace._id,
        actorId: userId,
        type: 'workspace:created',
        metadata: { name: workspace.name },
      });

      return workspace;
    },

    async listForUser(userId) {
      const memberships = await WorkspaceMember.find({
        userId,
        status: 'active',
        deletedAt: null,
      }).select('workspaceId');
      const workspaceIds = memberships.map(({ workspaceId }) => workspaceId);
      return Workspace.find({ _id: { $in: workspaceIds }, deletedAt: null }).sort({ createdAt: -1 });
    },

    async getForUser(workspaceId, userId) {
      const { workspace, membership } = await assertActiveMember(workspaceId, userId);
      const workspaceObj = workspace.toObject();
      workspaceObj.role = membership.role;
      return workspaceObj;
    },

    async update(workspaceId, { name, description }, userId) {
      const { workspace, membership } = await assertActiveMember(workspaceId, userId);

      if (membership.role !== 'owner' && membership.role !== 'admin') {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to update this workspace');
      }

      if (name !== undefined) {
        workspace.name = name;
        workspace.slug = workspaceSlug(workspace.name, workspace._id);
      }
      if (description !== undefined) {
        workspace.description = description;
      }

      await workspace.save();
      const workspaceObj = workspace.toObject();
      workspaceObj.role = membership.role;

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'workspace:updated',
        metadata: { name: workspace.name },
      });
      return workspaceObj;
    },

    async delete(workspaceId, userId) {
      const { workspace, membership } = await assertActiveMember(workspaceId, userId);

      if (membership.role !== 'owner') {
        throw new ApiError(403, 'FORBIDDEN', 'Only the workspace owner can delete this workspace');
      }

      const now = new Date();
      workspace.deletedAt = now;
      await workspace.save();

      const activeFiles = await FileRecord.find({
        workspaceId: workspace._id,
        deletedAt: null,
      })
        .select('storageKey')
        .lean();

      const storage = getStorageProvider();
      await Promise.all(
        activeFiles
          .filter((record) => record.storageKey)
          .map((record) => storage.deleteFile(record.storageKey).catch(() => {})),
      );

      await Promise.all([
        WorkspaceMember.updateMany(
          { workspaceId: workspace._id, status: 'active', deletedAt: null },
          { status: 'removed', deletedAt: now },
        ),
        Task.updateMany(
          { workspaceId: workspace._id, deletedAt: null },
          { deletedAt: now },
        ),
        Note.updateMany(
          { workspaceId: workspace._id, deletedAt: null },
          { deletedAt: now },
        ),
        FileRecord.updateMany(
          { workspaceId: workspace._id, deletedAt: null },
          { deletedAt: now },
        ),
        Meeting.updateMany(
          { workspaceId: workspace._id, deletedAt: null },
          { deletedAt: now },
        ),
      ]);

      return { success: true };
    },

    async listMembers(workspaceId, userId) {
      await assertActiveMember(workspaceId, userId);

      const members = await WorkspaceMember.find({
        workspaceId,
        status: 'active',
        deletedAt: null,
      })
        .populate('userId', 'name email avatarUrl')
        .sort({ createdAt: 1 });

      return members.map(formatMember);
    },

    async addMember(workspaceId, { email, role = 'member' }, userId) {
      const { membership: callerMembership } = await assertActiveMember(workspaceId, userId);

      if (callerMembership.role !== 'owner' && callerMembership.role !== 'admin') {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to add members to this workspace');
      }

      if (role === 'owner') {
        throw new ApiError(400, 'INVALID_ROLE', 'Cannot assign owner role when adding a member');
      }

      const normalizedEmail = email.trim().toLowerCase();
      const targetUser = await User.findOne({ email: normalizedEmail });
      if (!targetUser) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'No user found with this email');
      }

      const existingMember = await WorkspaceMember.findOne({
        workspaceId,
        userId: targetUser._id,
      });

      if (existingMember) {
        if (existingMember.status === 'active' && !existingMember.deletedAt) {
          throw new ApiError(409, 'MEMBER_ALREADY_EXISTS', 'User is already a member of this workspace');
        }

        existingMember.status = 'active';
        existingMember.role = role;
        existingMember.invitedBy = userId;
        existingMember.joinedAt = new Date();
        existingMember.deletedAt = null;
        await existingMember.save();
        await existingMember.populate('userId', 'name email avatarUrl');

        await activityService.recordActivity({
          workspaceId,
          actorId: userId,
          type: 'member:added',
          metadata: {
            memberId: existingMember._id,
            userId: targetUser._id,
            name: targetUser.name,
            role: existingMember.role,
          },
        });

        return formatMember(existingMember);
      }

      const newMember = await WorkspaceMember.create({
        workspaceId,
        userId: targetUser._id,
        role,
        invitedBy: userId,
        status: 'active',
        joinedAt: new Date(),
        deletedAt: null,
      });

      await newMember.populate('userId', 'name email avatarUrl');

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'member:added',
        metadata: {
          memberId: newMember._id,
          userId: targetUser._id,
          name: targetUser.name,
          role: newMember.role,
        },
      });

      return formatMember(newMember);
    },

    async updateMemberRole(workspaceId, memberId, { role }, userId) {
      const { membership: callerMembership } = await assertActiveMember(workspaceId, userId);

      if (callerMembership.role !== 'owner' && callerMembership.role !== 'admin') {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to manage member roles');
      }

      const targetMember = await WorkspaceMember.findOne({
        _id: memberId,
        workspaceId,
        status: 'active',
        deletedAt: null,
      }).populate('userId', 'name email avatarUrl');

      if (!targetMember) {
        throw memberNotFound();
      }

      if (targetMember.role === role) {
        return formatMember(targetMember);
      }

      // Admin permission restrictions
      if (callerMembership.role === 'admin') {
        if (targetMember.role === 'owner') {
          throw new ApiError(403, 'FORBIDDEN', 'Admins cannot change the workspace owner’s role');
        }
        if (role === 'owner') {
          throw new ApiError(403, 'FORBIDDEN', 'Only the workspace owner can transfer ownership');
        }
        if (targetMember.role === 'admin' && String(targetMember.userId._id || targetMember.userId) !== String(userId)) {
          throw new ApiError(403, 'FORBIDDEN', 'Admins cannot change another admin’s role');
        }
      }

      // Transferring ownership
      if (role === 'owner') {
        if (callerMembership.role !== 'owner') {
          throw new ApiError(403, 'FORBIDDEN', 'Only the workspace owner can transfer ownership');
        }

        callerMembership.role = 'admin';
        await callerMembership.save();

        targetMember.role = 'owner';
        await targetMember.save();

        await activityService.recordActivity({
          workspaceId,
          actorId: userId,
          type: 'member:updated',
          metadata: {
            memberId: targetMember._id,
            userId: targetMember.userId?._id || targetMember.userId,
            role: 'owner',
          },
        });

        return formatMember(targetMember);
      }

      // Demoting owner without transferring ownership
      if (targetMember.role === 'owner' && role !== 'owner') {
        throw new ApiError(400, 'INVALID_ROLE_TRANSITION', 'Cannot demote the workspace owner without transferring ownership');
      }

      targetMember.role = role;
      await targetMember.save();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'member:updated',
        metadata: {
          memberId: targetMember._id,
          userId: targetMember.userId?._id || targetMember.userId,
          role,
        },
      });

      return formatMember(targetMember);
    },

    async removeMember(workspaceId, memberId, userId) {
      const { membership: callerMembership } = await assertActiveMember(workspaceId, userId);

      const targetMember = await WorkspaceMember.findOne({
        _id: memberId,
        workspaceId,
        status: 'active',
        deletedAt: null,
      });

      if (!targetMember) {
        throw memberNotFound();
      }

      if (targetMember.role === 'owner') {
        throw new ApiError(400, 'INVALID_OPERATION', 'The workspace owner cannot be removed. Transfer ownership before leaving.');
      }

      const isSelf = String(targetMember.userId) === String(userId);
      if (!isSelf) {
        if (callerMembership.role === 'member') {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to remove members from this workspace');
        }
        if (callerMembership.role === 'admin' && targetMember.role === 'admin') {
          throw new ApiError(403, 'FORBIDDEN', 'Admins cannot remove other admins');
        }
      }

      targetMember.status = 'removed';
      targetMember.deletedAt = new Date();
      await targetMember.save();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'member:removed',
        metadata: {
          memberId: targetMember._id,
          userId: targetMember.userId,
        },
      });

      return { success: true };
    },

    async inviteMember(workspaceId, { email, role = 'member' }, userId) {
      const { workspace, membership: callerMembership } = await assertActiveMember(workspaceId, userId);

      if (callerMembership.role !== 'owner' && callerMembership.role !== 'admin') {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to invite members to this workspace');
      }

      if (role === 'owner') {
        throw new ApiError(400, 'INVALID_ROLE', 'Cannot assign owner role in an invitation');
      }

      const normalizedEmail = email.trim().toLowerCase();
      const targetUser = await User.findOne({ email: normalizedEmail });
      if (!targetUser) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'No user found with this email');
      }

      let memberDoc = await WorkspaceMember.findOne({
        workspaceId,
        userId: targetUser._id,
      });

      if (memberDoc) {
        if (memberDoc.status === 'active' && !memberDoc.deletedAt) {
          throw new ApiError(409, 'MEMBER_ALREADY_EXISTS', 'User is already a member of this workspace');
        }
        if (memberDoc.status === 'invited' && !memberDoc.deletedAt) {
          throw new ApiError(409, 'INVITATION_ALREADY_EXISTS', 'User already has a pending invitation');
        }

        memberDoc.status = 'invited';
        memberDoc.role = role;
        memberDoc.invitedBy = userId;
        memberDoc.deletedAt = null;
        await memberDoc.save();
      } else {
        memberDoc = await WorkspaceMember.create({
          workspaceId,
          userId: targetUser._id,
          role,
          invitedBy: userId,
          status: 'invited',
          deletedAt: null,
        });
      }

      await memberDoc.populate('userId', 'name email avatarUrl');

      await notificationService.createNotification({
        userId: targetUser._id,
        workspaceId,
        type: 'workspace:invitation',
        title: `Invitation to join "${workspace.name}"`,
        body: `You were invited as ${role}. Open Workspaces to accept or decline.`,
        link: '/workspaces',
      });

      return formatMember(memberDoc);
    },

    async listUserInvitations(userId) {
      const records = await WorkspaceMember.find({
        userId,
        status: 'invited',
        deletedAt: null,
      })
        .populate('workspaceId', 'name description slug deletedAt')
        .populate('invitedBy', 'name email')
        .sort({ createdAt: -1 })
        .lean();

      return records
        .filter((rec) => rec.workspaceId && !rec.workspaceId.deletedAt)
        .map((rec) => ({
          _id: rec._id,
          workspaceId: rec.workspaceId._id,
          role: rec.role,
          status: rec.status,
          createdAt: rec.createdAt,
          workspace: {
            _id: rec.workspaceId._id,
            name: rec.workspaceId.name,
            description: rec.workspaceId.description || '',
          },
          inviter: rec.invitedBy
            ? {
                _id: rec.invitedBy._id,
                name: rec.invitedBy.name,
                email: rec.invitedBy.email,
              }
            : undefined,
        }));
    },

    async respondToInvitation(workspaceId, userId, action) {
      const workspace = await Workspace.findOne({ _id: workspaceId, deletedAt: null });
      if (!workspace) {
        throw workspaceNotFound();
      }

      const invitation = await WorkspaceMember.findOne({
        workspaceId,
        userId,
        status: 'invited',
        deletedAt: null,
      });

      if (!invitation) {
        throw new ApiError(404, 'INVITATION_NOT_FOUND', 'No pending workspace invitation found');
      }

      if (action === 'accept') {
        invitation.status = 'active';
        invitation.joinedAt = new Date();
        invitation.deletedAt = null;
        await invitation.save();

        const actingUser = await User.findById(userId).select('name').lean();
        await activityService.recordActivity({
          workspaceId,
          actorId: userId,
          type: 'member:added',
          metadata: {
            memberId: invitation._id,
            userId,
            name: actingUser?.name,
            role: invitation.role,
            via: 'invitation',
          },
        });

        const workspaceObj = workspace.toObject();
        workspaceObj.role = invitation.role;
        return {
          status: 'active',
          workspace: workspaceObj,
          invitation: formatMember(invitation),
        };
      }

      invitation.status = 'removed';
      invitation.deletedAt = new Date();
      await invitation.save();

      return {
        status: 'declined',
        invitation: formatMember(invitation),
      };
    },
  };
}

