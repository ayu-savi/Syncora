import { z } from 'zod';
import { TASK_PRIORITIES, TASK_STATUSES } from '../models/Task.js';

const objectIdRegex = /^[a-f\d]{24}$/i;

function parseDateInput(val) {
  if (val === '' || val === null || val === undefined) return null;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new Error('Invalid date');
  }
  return d;
}

export const createTaskSchema = z.object({
  title: z
    .string({ required_error: 'Task title is required' })
    .trim()
    .min(1, 'Task title is required')
    .max(200, 'Title cannot exceed 200 characters'),
  description: z
    .string()
    .trim()
    .max(10000, 'Description cannot exceed 10,000 characters')
    .optional()
    .default(''),
  status: z
    .enum(TASK_STATUSES, {
      errorMap: () => ({ message: 'Status must be todo, in_progress, done, or blocked' }),
    })
    .optional()
    .default('todo'),
  priority: z
    .enum(TASK_PRIORITIES, {
      errorMap: () => ({ message: 'Priority must be low, medium, or high' }),
    })
    .optional()
    .default('medium'),
  assigneeId: z
    .preprocess(
      (val) => (val === '' || val === undefined ? null : val),
      z.string().regex(objectIdRegex, 'Invalid assignee ID').nullable(),
    )
    .optional()
    .default(null),
  dueDate: z
    .preprocess(
      (val) => {
        try {
          return parseDateInput(val);
        } catch {
          return val;
        }
      },
      z.date({ invalid_type_error: 'Invalid due date' }).nullable(),
    )
    .optional()
    .default(null),
  sourceMeetingId: z
    .preprocess(
      (val) => (val === '' || val === undefined ? null : val),
      z.string().regex(objectIdRegex, 'Invalid meeting ID').nullable(),
    )
    .optional()
    .default(null),
});

export const updateTaskSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Task title cannot be empty')
      .max(200, 'Title cannot exceed 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(10000, 'Description cannot exceed 10,000 characters')
      .optional(),
    status: z
      .enum(TASK_STATUSES, {
        errorMap: () => ({ message: 'Status must be todo, in_progress, done, or blocked' }),
      })
      .optional(),
    priority: z
      .enum(TASK_PRIORITIES, {
        errorMap: () => ({ message: 'Priority must be low, medium, or high' }),
      })
      .optional(),
    assigneeId: z
      .preprocess(
        (val) => (val === '' ? null : val),
        z.string().regex(objectIdRegex, 'Invalid assignee ID').nullable(),
      )
      .optional(),
    dueDate: z
      .preprocess(
        (val) => {
          try {
            return parseDateInput(val);
          } catch {
            return val;
          }
        },
        z.date({ invalid_type_error: 'Invalid due date' }).nullable(),
      )
      .optional(),
    sourceMeetingId: z
      .preprocess(
        (val) => (val === '' ? null : val),
        z.string().regex(objectIdRegex, 'Invalid meeting ID').nullable(),
      )
      .optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined
      || data.description !== undefined
      || data.status !== undefined
      || data.priority !== undefined
      || data.assigneeId !== undefined
      || data.dueDate !== undefined
      || data.sourceMeetingId !== undefined,
    { message: 'At least one field to update must be provided' },
  );

export const taskIdParamsSchema = z.object({
  workspaceId: z.string().regex(objectIdRegex, 'Workspace ID is invalid'),
  taskId: z.string().regex(objectIdRegex, 'Task ID is invalid'),
});

export const listTasksQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assigneeId: z.string().regex(objectIdRegex, 'Invalid assignee ID').optional(),
  sourceMeetingId: z.string().regex(objectIdRegex, 'Invalid meeting ID').optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  search: z.string().trim().max(100).optional(),
});

