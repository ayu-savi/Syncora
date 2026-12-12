import crypto from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import { FileRecord } from '../models/FileRecord.js';
import { getStorageProvider } from '../lib/storage/storageService.js';
import { validateUploadedFile } from '../validators/fileValidator.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';
import { defaultActivityService } from './activityService.js';

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatFileRecord(file) {
  const uploader = file.uploadedBy;
  return {
    _id: file._id,
    workspaceId: file.workspaceId,
    filename: file.filename,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    visibility: file.visibility || 'workspace',
    uploadedBy: uploader?._id || uploader,
    uploader:
      uploader && typeof uploader === 'object' && uploader.name
        ? {
            _id: uploader._id,
            name: uploader.name,
            email: uploader.email,
          }
        : undefined,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
  };
}

export function createFileService(customStorage = null, activityService = defaultActivityService) {
  const storage = customStorage || getStorageProvider();

  return {
    async listFiles(workspaceId, userId, query = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const filter = {
        workspaceId,
        deletedAt: null,
      };

      if (query.search && query.search.trim()) {
        filter.filename = { $regex: escapeRegex(query.search.trim()), $options: 'i' };
      }

      const limit = query.limit || 50;

      const records = await FileRecord.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('uploadedBy', '_id name email');

      return {
        files: records.map(formatFileRecord),
      };
    },

    async getFileMetadata(workspaceId, fileId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const file = await FileRecord.findOne({
        _id: fileId,
        workspaceId,
        deletedAt: null,
      }).populate('uploadedBy', '_id name email');

      if (!file) {
        throw new ApiError(404, 'NOT_FOUND', 'File was not found');
      }

      return {
        file: formatFileRecord(file),
      };
    },

    async uploadFile(workspaceId, userId, file) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const { cleanFilename, extension, mimeType } = validateUploadedFile(file);

      // Generate a collision-resistant, traversal-safe storage key
      const safeKey = `${workspaceId}/${crypto.randomUUID()}${extension}`;

      await storage.saveFile({ storageKey: safeKey, buffer: file.buffer });

      try {
        const fileRecord = await FileRecord.create({
          workspaceId,
          uploadedBy: userId,
          filename: cleanFilename,
          storageKey: safeKey,
          mimeType,
          sizeBytes: file.size,
          visibility: 'workspace',
        });

        await fileRecord.populate('uploadedBy', '_id name email');

        await activityService.recordActivity({
          workspaceId,
          actorId: userId,
          type: 'file:uploaded',
          metadata: {
            fileId: fileRecord._id,
            filename: fileRecord.filename,
            mimeType: fileRecord.mimeType,
            sizeBytes: fileRecord.sizeBytes,
          },
        });

        return {
          file: formatFileRecord(fileRecord),
        };
      } catch (dbError) {
        // Rollback uploaded storage bytes if metadata persistence fails
        await storage.deleteFile(safeKey).catch(() => {});
        throw dbError;
      }
    },

    async getFileForDownload(workspaceId, fileId, userId) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const file = await FileRecord.findOne({
        _id: fileId,
        workspaceId,
        deletedAt: null,
      });

      if (!file) {
        throw new ApiError(404, 'NOT_FOUND', 'File was not found');
      }

      const exists = await storage.fileExists(file.storageKey);
      if (!exists) {
        throw new ApiError(404, 'NOT_FOUND', 'File content was not found');
      }

      const stream = storage.createReadStream(file.storageKey);

      return {
        file,
        stream,
      };
    },

    async deleteFile(workspaceId, fileId, userId) {
      const { membership } = await assertActiveWorkspaceMember(workspaceId, userId);

      const file = await FileRecord.findOne({
        _id: fileId,
        workspaceId,
        deletedAt: null,
      });

      if (!file) {
        throw new ApiError(404, 'NOT_FOUND', 'File was not found');
      }

      const isUploader = String(file.uploadedBy) === String(userId);
      const isAdminOrOwner = membership.role === 'admin' || membership.role === 'owner';

      if (!isUploader && !isAdminOrOwner) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to delete this file');
      }

      file.deletedAt = new Date();
      await file.save();

      await activityService.recordActivity({
        workspaceId,
        actorId: userId,
        type: 'file:deleted',
        metadata: {
          fileId: file._id,
          filename: file.filename,
        },
      });

      return {
        message: 'File deleted successfully',
      };
    },
  };
}

