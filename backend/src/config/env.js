import 'dotenv/config';
import { z } from 'zod';

const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  CLIENT_URL: z.string().url().default('http://localhost:5173'),
  CORS_ORIGIN: z.string().optional().default(''),
  COOKIE_SECURE: z.enum(['true', 'false', '']).optional().default(''),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/syncora'),
  JWT_ACCESS_SECRET: z.string().min(32).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  AI_PROVIDER: z.enum(['mock', 'openai']).default('mock'),
  AI_API_KEY: z.string().optional().default(''),
  AI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  AI_MODEL: z.string().min(1).default('gpt-4o-mini'),
  AI_TRANSCRIBE_MODEL: z.string().min(1).default('whisper-1'),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(20000),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default('us-east-1'),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY_ID: z.string().optional().default(''),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(''),
  REDIS_URL: z.string().optional().default(''),
  RATE_LIMIT_ENABLED: z.enum(['true', 'false', '']).optional().default(''),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(40),
  UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  AI_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
}).superRefine((config, context) => {
  if (config.NODE_ENV !== 'test' && !config.JWT_ACCESS_SECRET) {
    context.addIssue({
      code: 'custom',
      path: ['JWT_ACCESS_SECRET'],
      message: 'JWT_ACCESS_SECRET is required outside the test environment',
    });
  }
  if (config.STORAGE_DRIVER === 's3') {
    if (!config.S3_BUCKET) {
      context.addIssue({
        code: 'custom',
        path: ['S3_BUCKET'],
        message: 'S3_BUCKET is required when STORAGE_DRIVER is s3',
      });
    }
    if (!config.S3_ACCESS_KEY_ID) {
      context.addIssue({
        code: 'custom',
        path: ['S3_ACCESS_KEY_ID'],
        message: 'S3_ACCESS_KEY_ID is required when STORAGE_DRIVER is s3',
      });
    }
    if (!config.S3_SECRET_ACCESS_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['S3_SECRET_ACCESS_KEY'],
        message: 'S3_SECRET_ACCESS_KEY is required when STORAGE_DRIVER is s3',
      });
    }
  }
});

const result = environmentSchema.safeParse(process.env);

if (!result.success) {
  const details = result.error.issues
    .map(({ path, message }) => `${path.join('.')}: ${message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

export const env = Object.freeze(result.data);
