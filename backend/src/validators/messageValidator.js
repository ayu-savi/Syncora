import { z } from 'zod';

export const sendMessageSchema = z.object({
  content: z.string().trim().min(1, 'Message content cannot be empty').max(5000),
  channel: z.enum(['workspace', 'meeting']).optional().default('workspace'),
  metadata: z.object({
    type: z.enum(['text', 'system', 'file', 'task-link']).optional().default('text'),
    mentionIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).optional().default([]),
    meetingId: z.string().regex(/^[a-f\d]{24}$/i).nullable().optional().default(null),
  }).optional().default({}),
});

export const listMessagesQuerySchema = z.object({
  channel: z.enum(['workspace', 'meeting']).optional().default('workspace'),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  before: z.string().datetime().optional(),
});

