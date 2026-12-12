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
