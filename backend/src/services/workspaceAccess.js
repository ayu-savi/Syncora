import { ApiError } from '../utils/ApiError.js';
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

