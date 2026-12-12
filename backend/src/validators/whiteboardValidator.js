import { z } from 'zod';

const MAX_ELEMENTS = 5000;
const MAX_STROKE_POINTS = 5000;
const MAX_COORD = 1000000;
const MIN_COORD = -1000000;

const coordSchema = z.number().finite().min(MIN_COORD, 'Coordinate is too small').max(MAX_COORD, 'Coordinate is too large');

const pointSchema = z.object({
  x: coordSchema,
  y: coordSchema,
});

export const whiteboardElementSchema = z.object({
  id: z.string().trim().min(1).max(100),
  type: z.enum(['pen', 'line', 'arrow', 'rectangle', 'circle', 'text', 'eraser']),
  color: z.string().trim().max(50).default('#1e293b'),
  strokeWidth: z.number().finite().min(1).max(100).default(2),
  points: z.array(pointSchema).max(MAX_STROKE_POINTS).optional(),
  x1: coordSchema.optional(),
  y1: coordSchema.optional(),
  x2: coordSchema.optional(),
  y2: coordSchema.optional(),
  x: coordSchema.optional(),
  y: coordSchema.optional(),
  width: z.number().finite().min(-MAX_COORD).max(MAX_COORD).optional(),
  height: z.number().finite().min(-MAX_COORD).max(MAX_COORD).optional(),
  text: z.string().max(1000, 'Text cannot exceed 1000 characters').optional()
    .refine((val) => !val || !/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi.test(val), {
      message: 'Text cannot contain script elements',
    }),
  fontSize: z.number().finite().min(8).max(200).optional(),
});

export const whiteboardStateSchema = z.object({
  elements: z.array(whiteboardElementSchema).max(MAX_ELEMENTS, `Whiteboard cannot exceed ${MAX_ELEMENTS} elements`),
  appState: z.record(z.string(), z.any()).optional().default({}),
});

export const updateWhiteboardStateSchema = z.object({
  state: whiteboardStateSchema,
  version: z.number().int().positive().optional(),
});

export const createWhiteboardSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(200, 'Title cannot exceed 200 characters').optional().default('Workspace Whiteboard'),
  state: whiteboardStateSchema.optional().default({ elements: [], appState: {} }),
});

export const whiteboardIdParamsSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i, 'Workspace ID is invalid'),
  whiteboardId: z.string().regex(/^[a-f\d]{24}$/i, 'Whiteboard ID is invalid'),
});

export const workspaceWhiteboardParamsSchema = z.object({
  workspaceId: z.string().regex(/^[a-f\d]{24}$/i, 'Workspace ID is invalid'),
});

