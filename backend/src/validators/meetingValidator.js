import { z } from 'zod';
import { MEETING_STATUSES } from '../models/Meeting.js';

const objectIdRegex = /^[a-f\d]{24}$/i;

export const PRIVILEGED_MEETING_FIELDS = [
  'status',
  'startedAt',
  'endedAt',
  'createdBy',
  'workspaceId',
  'deletedAt',
];

const ISO_DATE_WITH_TZ_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i;

const requiredDateSchema = (
  requiredMsg = 'Scheduled start time is required',
  invalidMsg = 'Invalid scheduled start date',
) =>
  z
    .custom((val) => val !== undefined && val !== null && val !== '', {
      message: requiredMsg,
    })
    .transform((val, ctx) => {
      if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
      if (typeof val === 'string') {
        if (!ISO_DATE_WITH_TZ_REGEX.test(val)) {
          ctx.addIssue({ code: 'custom', message: invalidMsg });
          return z.NEVER;
        }
        const d = new Date(val);
        if (!Number.isNaN(d.getTime())) return d;
      }
      ctx.addIssue({ code: 'custom', message: invalidMsg });
      return z.NEVER;
    });

const optionalDateSchema = (invalidMsg = 'Invalid date format') =>
  z
    .custom(() => true)
    .transform((val, ctx) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      if (val instanceof Date && !Number.isNaN(val.getTime())) return val;
      if (typeof val === 'string') {
        if (!ISO_DATE_WITH_TZ_REGEX.test(val)) {
          ctx.addIssue({ code: 'custom', message: invalidMsg });
          return z.NEVER;
        }
        const d = new Date(val);
        if (!Number.isNaN(d.getTime())) return d;
      }
      ctx.addIssue({ code: 'custom', message: invalidMsg });
      return z.NEVER;
    })
    .optional();

export const createScheduledMeetingSchema = z
  .object({
    title: z
      .string({ message: 'Meeting title is required' })
      .trim()
      .min(1, 'Meeting title is required')
      .max(150, 'Title cannot exceed 150 characters'),
    description: z
      .string()
      .trim()
      .max(1000, 'Description cannot exceed 1000 characters')
      .optional()
      .default(''),
    scheduledStartAt: requiredDateSchema(
      'Scheduled start time is required',
      'Invalid scheduled start date',
    ),
    scheduledEndAt: optionalDateSchema('Invalid scheduled end date').default(null),
    recordingEnabled: z.boolean().optional().default(false),
    transcriptEnabled: z.boolean().optional().default(false),
  })
  .refine(
    (data) => {
      if (data.scheduledEndAt && data.scheduledStartAt) {
        return (
          new Date(data.scheduledEndAt).getTime() >
          new Date(data.scheduledStartAt).getTime()
        );
      }
      return true;
    },
    {
      message: 'Scheduled end time must be after scheduled start time',
      path: ['scheduledEndAt'],
    },
  );

export const createInstantMeetingSchema = z.object({
  title: z
    .string({ message: 'Meeting title is required' })
    .trim()
    .min(1, 'Meeting title is required')
    .max(150, 'Title cannot exceed 150 characters'),
  description: z
    .string()
    .trim()
    .max(1000, 'Description cannot exceed 1000 characters')
    .optional()
    .default(''),
  recordingEnabled: z.boolean().optional().default(false),
  transcriptEnabled: z.boolean().optional().default(false),
});

export const updateMeetingMetadataSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Meeting title cannot be empty')
      .max(150, 'Title cannot exceed 150 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(1000, 'Description cannot exceed 1000 characters')
      .optional(),
    scheduledStartAt: optionalDateSchema('Invalid scheduled start date'),
    scheduledEndAt: optionalDateSchema('Invalid scheduled end date'),
    recordingEnabled: z.boolean().optional(),
    transcriptEnabled: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.scheduledStartAt !== undefined ||
      data.scheduledEndAt !== undefined ||
      data.recordingEnabled !== undefined ||
      data.transcriptEnabled !== undefined,
    { message: 'At least one field to update must be provided' },
  )
  .refine(
    (data) => {
      if (data.scheduledStartAt && data.scheduledEndAt) {
        return (
          new Date(data.scheduledEndAt).getTime() >
          new Date(data.scheduledStartAt).getTime()
        );
      }
      return true;
    },
    {
      message: 'Scheduled end time must be after scheduled start time',
      path: ['scheduledEndAt'],
    },
  );

export const listMeetingsQuerySchema = z
  .object({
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
      .default(20),
    status: z
      .enum(MEETING_STATUSES, {
        message: 'Status must be scheduled, live, or ended',
      })
      .optional(),
    from: optionalDateSchema('Invalid date format'),
    to: optionalDateSchema('Invalid date format'),
  })
  .refine(
    (data) => {
      if (data.from && data.to) {
        return new Date(data.to).getTime() >= new Date(data.from).getTime();
      }
      return true;
    },
    {
      message: 'To date must be on or after from date',
      path: ['to'],
    },
  );

export const meetingIdParamsSchema = z.object({
  workspaceId: z.string().regex(objectIdRegex, 'Workspace ID is invalid'),
  meetingId: z.string().regex(objectIdRegex, 'Meeting ID is invalid'),
});

export const meetingIdOnlyParamsSchema = z.object({
  meetingId: z.string().regex(objectIdRegex, 'Meeting ID is invalid'),
});

export const createMeetingSchema = z
  .object({
    title: z
      .string({ message: 'Meeting title is required' })
      .trim()
      .min(1, 'Meeting title is required')
      .max(150, 'Title cannot exceed 150 characters'),
    description: z
      .string()
      .trim()
      .max(1000, 'Description cannot exceed 1000 characters')
      .optional()
      .default(''),
    scheduledStartAt: optionalDateSchema('Invalid scheduled start date'),
    scheduledEndAt: optionalDateSchema('Invalid scheduled end date'),
    recordingEnabled: z.boolean().optional().default(false),
    transcriptEnabled: z.boolean().optional().default(false),
  })
  .strict()
  .refine(
    (data) => {
      if (data.scheduledEndAt && data.scheduledStartAt) {
        return (
          new Date(data.scheduledEndAt).getTime() >
          new Date(data.scheduledStartAt).getTime()
        );
      }
      return true;
    },
    {
      message: 'Scheduled end time must be after scheduled start time',
      path: ['scheduledEndAt'],
    },
  )
  .refine(
    (data) => {
      if (data.scheduledEndAt && !data.scheduledStartAt) {
        return false;
      }
      return true;
    },
    {
      message: 'Scheduled start time is required when scheduled end time is provided',
      path: ['scheduledStartAt'],
    },
  );

export const updateMeetingSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Meeting title cannot be empty')
      .max(150, 'Title cannot exceed 150 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(1000, 'Description cannot exceed 1000 characters')
      .optional(),
    scheduledStartAt: optionalDateSchema('Invalid scheduled start date'),
    scheduledEndAt: optionalDateSchema('Invalid scheduled end date'),
    recordingEnabled: z.boolean().optional(),
    transcriptEnabled: z.boolean().optional(),
    status: z
      .enum(MEETING_STATUSES, {
        message: 'Status must be scheduled, live, or ended',
      })
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.scheduledStartAt !== undefined ||
      data.scheduledEndAt !== undefined ||
      data.recordingEnabled !== undefined ||
      data.transcriptEnabled !== undefined ||
      data.status !== undefined,
    { message: 'At least one field to update must be provided' },
  )
  .refine(
    (data) => {
      if (data.scheduledStartAt && data.scheduledEndAt) {
        return (
          new Date(data.scheduledEndAt).getTime() >
          new Date(data.scheduledStartAt).getTime()
        );
      }
      return true;
    },
    {
      message: 'Scheduled end time must be after scheduled start time',
      path: ['scheduledEndAt'],
    },
  );

export const MAX_SDP_SIZE = 65536; // 64 KB
export const MAX_CANDIDATE_SIZE = 8192; // 8 KB

export const webrtcOfferSchema = z.object({
  meetingId: z.string({ message: 'Meeting ID is required' }).trim().min(1, 'Meeting ID is required').max(100),
  targetUserId: z.string({ message: 'Target user ID is required' }).trim().min(1, 'Target user ID is required').max(100),
  offer: z.object({
    type: z.literal('offer', { message: "Offer type must be 'offer'" }),
    sdp: z.string({ message: 'SDP string is required' }).min(1, 'SDP string cannot be empty').max(MAX_SDP_SIZE, 'SDP exceeds maximum size (64KB)'),
  }),
});

export const webrtcAnswerSchema = z.object({
  meetingId: z.string({ message: 'Meeting ID is required' }).trim().min(1, 'Meeting ID is required').max(100),
  targetUserId: z.string({ message: 'Target user ID is required' }).trim().min(1, 'Target user ID is required').max(100),
  answer: z.object({
    type: z.literal('answer', { message: "Answer type must be 'answer'" }),
    sdp: z.string({ message: 'SDP string is required' }).min(1, 'SDP string cannot be empty').max(MAX_SDP_SIZE, 'SDP exceeds maximum size (64KB)'),
  }),
});

export const webrtcIceCandidateSchema = z.object({
  meetingId: z.string({ message: 'Meeting ID is required' }).trim().min(1, 'Meeting ID is required').max(100),
  targetUserId: z.string({ message: 'Target user ID is required' }).trim().min(1, 'Target user ID is required').max(100),
  candidate: z.union([
    z.null(),
    z.object({
      candidate: z.string().max(MAX_CANDIDATE_SIZE, 'Candidate exceeds maximum size').optional().nullable(),
      sdpMid: z.string().max(256).optional().nullable(),
      sdpMLineIndex: z.number().int().optional().nullable(),
      usernameFragment: z.string().max(256).optional().nullable(),
    }),
  ]),
});

export const webrtcScreenShareSchema = z.object({
  meetingId: z.string({ message: 'Meeting ID is required' }).trim().min(1, 'Meeting ID is required').max(100),
});

