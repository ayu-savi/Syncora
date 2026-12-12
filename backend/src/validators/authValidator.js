import { z } from 'zod';

const passwordSchema = z.string()
  .min(12, 'Password must be at least 12 characters long')
  .refine(
    (password) => Buffer.byteLength(password, 'utf8') <= 72,
    'Password must not exceed 72 UTF-8 bytes',
  );

const emailSchema = z.string()
  .trim()
  .email('A valid email address is required')
  .max(254)
  .transform((email) => email.toLowerCase());

export const registrationSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});
