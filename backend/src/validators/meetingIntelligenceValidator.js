import { z } from 'zod';
import { TRANSCRIPT_SOURCES } from '../models/TranscriptSegment.js';

export const listTranscriptSegmentsQuerySchema = z.object({
  page: z.coerce
    .number()
    .int()
    .min(1, 'Page must be at least 1')
    .optional()
    .default(1),
  limit: z.coerce
    .number()
    .int()
    .min(1, 'Limit must be at least 1')
    .max(100, 'Limit cannot exceed 100')
    .optional()
    .default(50),
});

export const transcriptSegmentInputSchema = z.object({
  speakerName: z
    .string()
    .trim()
    .min(1, 'Speaker name cannot be empty')
    .max(120, 'Speaker name cannot exceed 120 characters')
    .optional(),
  text: z
    .string({ message: 'Transcript text is required' })
    .trim()
    .min(1, 'Transcript text cannot be empty')
    .max(5000, 'Transcript text cannot exceed 5000 characters'),
  timestampMs: z.coerce
    .number()
    .min(0, 'Timestamp cannot be negative')
    .optional()
    .default(0),
  source: z
    .enum(TRANSCRIPT_SOURCES)
    .optional()
    .default('manual'),
});

export const createTranscriptSegmentsBodySchema = z.union([
  z.object({
    segments: z
      .array(transcriptSegmentInputSchema)
      .min(1, 'At least one transcript segment is required')
      .max(50, 'Cannot submit more than 50 transcript segments at once'),
  }),
  transcriptSegmentInputSchema,
]);

export const audioTranscriptMetadataSchema = z.object({
  speakerName: z
    .string()
    .trim()
    .min(1, 'Speaker name cannot be empty')
    .max(120, 'Speaker name cannot exceed 120 characters')
    .optional(),
  timestampMs: z.coerce
    .number()
    .min(0, 'Timestamp cannot be negative')
    .optional()
    .default(0),
  language: z
    .string()
    .trim()
    .min(2)
    .max(16)
    .optional(),
});

export const generateIntelligenceBodySchema = z
  .object({
    force: z.boolean().optional().default(false),
  })
  .optional()
  .default({});

const objectIdRegex = /^[a-f\d]{24}$/i;

export const approvedActionItemInputSchema = z.object({
  itemId: z
    .string({ message: 'Action item ID is required' })
    .trim()
    .min(1, 'Action item ID is required')
    .max(120),
  title: z
    .string({ message: 'Task title is required' })
    .trim()
    .min(1, 'Task title cannot be empty')
    .max(200, 'Task title cannot exceed 200 characters'),
  description: z
    .string()
    .trim()
    .max(1500, 'Description cannot exceed 1500 characters')
    .optional()
    .default(''),
  priority: z
    .enum(['low', 'medium', 'high', 'urgent'])
    .optional()
    .default('medium'),
  assigneeId: z
    .union([
      z.string().regex(objectIdRegex, 'Invalid assignee ID'),
      z.literal(''),
      z.null(),
    ])
    .optional()
    .transform((val) => (val ? val : null))
    .default(null),
  dueDate: z
    .union([z.string().trim().max(40), z.null()])
    .optional()
    .transform((val) => (val ? val : null))
    .default(null),
});

export const approveActionItemsBodySchema = z.object({
  items: z
    .array(approvedActionItemInputSchema)
    .min(1, 'Select at least one action item to approve')
    .max(25, 'Cannot approve more than 25 action items at once'),
});

export const actionItemParamsSchema = z.object({
  meetingId: z.string().regex(objectIdRegex, 'Invalid meeting ID format'),
  itemId: z.string().trim().min(1, 'Invalid action item ID').max(120),
});
