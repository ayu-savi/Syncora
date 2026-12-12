import { z } from 'zod';

export const listActivitiesQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'Page must be at least 1').optional().default(1),
  limit: z.coerce.number().int().min(1, 'Limit must be at least 1').max(100, 'Limit cannot exceed 100').optional().default(20),
  type: z.string().trim().min(1, 'Type filter cannot be empty').max(100, 'Type filter cannot exceed 100 characters').optional(),
});

