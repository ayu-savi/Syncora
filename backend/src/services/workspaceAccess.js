import { ApiError } from '../utils/ApiError.js';
import { Meeting } from '../models/Meeting.js';
import { Workspace } from '../models/Workspace.js';
import { WorkspaceMember } from '../models/WorkspaceMember.js';

export async function assertActiveWorkspaceMember(workspaceId, userId) {
  const workspace = await Workspace.findOne({ _id: workspaceId, deletedAt: null });
  if (!workspace) {
    throw new ApiError(404, 'NOT_FOUND', 'Workspace was not found');
  }

  const membership = await WorkspaceMember.findOne({
    workspaceId,
    userId,
    status: 'active',
    deletedAt: null,
  });
  if (!membership) {
    throw new ApiError(404, 'NOT_FOUND', 'Workspace was not found');
  }

  return { workspace, membership };
}

export async function assertWorkspaceMeetingExists(workspaceId, meetingId) {
  if (!meetingId) return null;
  const meeting = await Meeting.findOne({
    _id: meetingId,
    workspaceId,
    deletedAt: null,
  }).lean();

  if (!meeting) {
    throw new ApiError(
      400,
      'INVALID_MEETING',
      'Referenced meeting must belong to this workspace',
    );
  }

  return meeting;
}

