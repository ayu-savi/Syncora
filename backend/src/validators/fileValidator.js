import path from 'node:path';
import { z } from 'zod';
import { ApiError } from '../utils/ApiError.js';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

export const ALLOWED_EXTENSIONS = new Set([
  // Documents
  '.pdf',
  '.txt',
  '.md',
  '.markdown',
  '.csv',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  // Images
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  // Data / Archives
  '.json',
  '.zip',
  // Media
  '.mp3',
  '.mp4',
  '.webm',
]);

export const BLOCKED_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.msi',
  '.dll',
  '.com',
  '.vbs',
  '.js',
  '.mjs',
  '.jar',
  '.scr',
  '.pif',
  '.reg',
  '.vbe',
  '.wsf',
  '.wsh',
  '.bin',
]);

const objectIdRegex = /^[0-9a-fA-F]{24}$/;

export const fileIdParamsSchema = z.object({
  workspaceId: z.string().regex(objectIdRegex, 'Invalid workspace ID'),
  fileId: z.string().regex(objectIdRegex, 'Invalid file ID'),
});

export const listFilesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  search: z.string().trim().max(100).optional(),
  sourceMeetingId: z.string().regex(objectIdRegex, 'Invalid meeting ID').optional(),
});

export function parseOptionalSourceMeetingId(value) {
  if (value === undefined || value === null || value === '' || value === 'null') {
    return null;
  }
  const str = String(value).trim();
  if (!objectIdRegex.test(str)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid meeting ID');
  }
  return str;
}

export function sanitizeFilename(originalName) {
  if (!originalName || typeof originalName !== 'string') {
    return 'unnamed_file';
  }
  // Strip paths and control characters
  const base = path.basename(originalName).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  return base.slice(0, 255) || 'unnamed_file';
}

export function validateUploadedFile(file) {
  if (!file) {
    throw new ApiError(400, 'NO_FILE_PROVIDED', 'A file is required for upload');
  }

  if (typeof file.size !== 'number' || file.size <= 0) {
    throw new ApiError(400, 'EMPTY_FILE', 'Cannot upload an empty file (0 bytes)');
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new ApiError(400, 'FILE_TOO_LARGE', `File size exceeds the 10MB limit`);
  }

  const rawFilename = file.originalname || file.name || '';
  const cleanFilename = sanitizeFilename(rawFilename);
  const ext = path.extname(cleanFilename).toLowerCase();

  if (!ext) {
    throw new ApiError(400, 'DISALLOWED_FILE_TYPE', 'Files without an extension are not allowed');
  }

  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new ApiError(400, 'DISALLOWED_FILE_TYPE', `Executable and script files (${ext}) are not permitted`);
  }

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new ApiError(400, 'DISALLOWED_FILE_TYPE', `File type "${ext}" is not supported`);
  }

  const mimeType = (file.mimetype || 'application/octet-stream').toLowerCase().trim();

  // Guard against executable MIME types
  if (
    mimeType.includes('executable') ||
    mimeType.includes('msdownload') ||
    mimeType.includes('x-sh') ||
    mimeType.includes('x-bat')
  ) {
    throw new ApiError(400, 'DISALLOWED_FILE_TYPE', 'Executable MIME types are not permitted');
  }

  return {
    cleanFilename,
    extension: ext,
    mimeType,
  };
}

