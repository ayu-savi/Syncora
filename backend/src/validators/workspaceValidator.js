import { z } from 'zod';

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(100),
  description: z.string().trim().max(500).optional().default(''),
});

export const workspaceIdParamsSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i, 'Workspace ID is invalid'),
});

export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(1, 'Workspace name is required').max(100).optional(),
  description: z.string().trim().max(500).optional(),
}).refine((data) => data.name !== undefined || data.description !== undefined, {
  message: 'At least one field (name or description) must be provided',
});

export const addMemberSchema = z.object({
  email: z.string().trim().email('Valid email is required').max(254),
  role: z.enum(['admin', 'member'], {
    errorMap: () => ({ message: 'Role must be admin or member' }),
  }).optional().default('member'),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(['owner', 'admin', 'member'], {
    errorMap: () => ({ message: 'Role must be owner, admin, or member' }),
  }),
});

export const memberIdParamsSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i, 'Workspace ID is invalid'),
  memberId: z.string().regex(/^[a-f\d]{24}$/i, 'Member ID is invalid'),
});

export const inviteMemberSchema = addMemberSchema;

export const respondInvitationSchema = z.object({
  action: z.enum(['accept', 'decline'], {
    errorMap: () => ({ message: 'Action must be accept or decline' }),
  }),
});

export const workspaceSearchQuerySchema = z.object({
  q: z
    .string({ message: 'Search query is required' })
    .trim()
    .min(1, 'Search query cannot be empty')
    .max(120, 'Search query cannot exceed 120 characters'),
});
