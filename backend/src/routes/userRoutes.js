import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { User } from '../models/User.js';
import { safeUser } from '../services/authService.js';
import { ApiError } from '../utils/ApiError.js';

const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name cannot be empty')
      .max(80, 'Name cannot exceed 80 characters')
      .optional(),
    title: z
      .string()
      .trim()
      .max(100, 'Title cannot exceed 100 characters')
      .optional(),
    bio: z
      .string()
      .trim()
      .max(500, 'Bio cannot exceed 500 characters')
      .optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.title !== undefined || data.bio !== undefined,
    { message: 'At least one profile field must be provided' },
  );

export function createUserRoutes() {
  const router = Router();
  router.use(authenticate);

  router.get('/me', async (req, res) => {
    const user = await User.findById(req.auth.userId);
    if (!user) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User was not found');
    }
    return res.json({
      success: true,
      data: { user: safeUser(user) },
    });
  });

  router.patch('/me/profile', validate({ body: updateProfileSchema }), async (req, res) => {
    const user = await User.findById(req.auth.userId);
    if (!user) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User was not found');
    }

    if (req.body.name !== undefined) user.name = req.body.name;
    if (req.body.title !== undefined) user.title = req.body.title;
    if (req.body.bio !== undefined) user.bio = req.body.bio;

    await user.save();

    return res.json({
      success: true,
      data: { user: safeUser(user) },
    });
  });

  return router;
}

export const userRoutes = createUserRoutes();
