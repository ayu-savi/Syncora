import { z } from 'zod';

const objectIdRegex = /^[a-f\d]{24}$/i;
const optionalMeetingIdSchema = z.preprocess(
  (val) => (val === '' || val === undefined ? null : val),
  z.string().regex(objectIdRegex, 'Invalid meeting ID').nullable(),
);

export const createNoteSchema = z.object({
  title: z.string().trim().min(1, 'Note title is required').max(200, 'Title cannot exceed 200 characters'),
  content: z.string().trim().max(50000, 'Content cannot exceed 50,000 characters').optional().default(''),
  tags: z.array(z.string().trim().max(50, 'Tag cannot exceed 50 characters')).max(20, 'Cannot exceed 20 tags').optional().default([]),
  linkedMeetingId: optionalMeetingIdSchema.optional().default(null),
  sourceMeetingId: optionalMeetingIdSchema.optional().default(null),
});

export const updateNoteSchema = z.object({
  title: z.string().trim().min(1, 'Note title cannot be empty').max(200, 'Title cannot exceed 200 characters').optional(),
  content: z.string().trim().max(50000, 'Content cannot exceed 50,000 characters').optional(),
  tags: z.array(z.string().trim().max(50, 'Tag cannot exceed 50 characters')).max(20, 'Cannot exceed 20 tags').optional(),
  linkedMeetingId: z.preprocess((val) => (val === '' ? null : val), z.string().regex(objectIdRegex, 'Invalid meeting ID').nullable()).optional(),
  sourceMeetingId: z.preprocess((val) => (val === '' ? null : val), z.string().regex(objectIdRegex, 'Invalid meeting ID').nullable()).optional(),
}).refine(
  (data) =>
    data.title !== undefined
    || data.content !== undefined
    || data.tags !== undefined
    || data.linkedMeetingId !== undefined
    || data.sourceMeetingId !== undefined,
  { message: 'At least one field to update must be provided' },
);

export const noteIdParamsSchema = z.object({
  workspaceId: z.string().regex(objectIdRegex, 'Workspace ID is invalid'),
  noteId: z.string().regex(objectIdRegex, 'Note ID is invalid'),
});

export const listNotesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  search: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(50).optional(),
  sourceMeetingId: z.string().regex(objectIdRegex, 'Invalid meeting ID').optional(),
});

