import { logger } from '../config/logger.js';
import { WorkspaceActivity } from '../models/WorkspaceActivity.js';
import { assertActiveWorkspaceMember } from './workspaceAccess.js';

const DISALLOWED_METADATA_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'accesstoken',
  'refreshtoken',
  'content', // raw note or message content
  'state', // raw canvas elements/state
  'buffer', // binary file buffer
  'secret',
  '__proto__',
  'constructor',
  'prototype',
]);

const MAX_METADATA_KEYS = 20;
const MAX_METADATA_STRING_LENGTH = 500;

export function sanitizeActivityMetadata(meta, depth = 0) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || depth > 2) {
    return {};
  }

  const sanitized = {};
  let keyCount = 0;

  for (const [key, value] of Object.entries(meta)) {
    if (keyCount >= MAX_METADATA_KEYS) break;

    const lowerKey = String(key).toLowerCase().trim();
    if (DISALLOWED_METADATA_KEYS.has(lowerKey) || DISALLOWED_METADATA_KEYS.has(key)) {
      continue;
    }

    if (value === null || typeof value === 'boolean' || typeof value === 'number') {
      sanitized[key] = value;
      keyCount += 1;
    } else if (typeof value === 'string') {
      sanitized[key] = value.slice(0, MAX_METADATA_STRING_LENGTH);
      keyCount += 1;
    } else if (typeof value === 'object') {
      if (value instanceof Date) {
        sanitized[key] = value.toISOString();
        keyCount += 1;
      } else if (
        (value && typeof value.toString === 'function' && (value._bsontype === 'ObjectID' || value.constructor?.name === 'ObjectId'))
        || (typeof value === 'object' && /^[0-9a-fA-F]{24}$/.test(String(value)))
      ) {
        sanitized[key] = String(value);
        keyCount += 1;
      } else if (!Array.isArray(value)) {
        sanitized[key] = sanitizeActivityMetadata(value, depth + 1);
        keyCount += 1;
      }
    }
  }

  return sanitized;
}

export function formatActivity(activity) {
  const actor = activity.actorId;
  return {
    _id: activity._id,
    workspaceId: activity.workspaceId,
    actorId: actor?._id || actor || null,
    actor:
      actor && typeof actor === 'object' && actor.name
        ? {
            _id: actor._id,
            name: actor.name,
            avatarUrl: actor.avatarUrl || null,
          }
        : undefined,
    type: activity.type,
    metadata: activity.metadata || {},
    createdAt: activity.createdAt,
    updatedAt: activity.updatedAt,
  };
}

export function createActivityService(activityLogger = logger) {
  return {
    /**
     * Records a workspace activity event.
     * Note: Designed to be fail-safe. If activity persistence fails,
     * the error is logged for observability and null is returned,
     * preventing primary user actions from failing.
     */
    async recordActivity({ workspaceId, actorId = null, type, metadata = {} }) {
      if (!workspaceId || !type) {
        activityLogger.warn(
          { workspaceId, type },
          'Skipping activity recording: workspaceId and type required',
        );
        return null;
      }

      try {
        const sanitizedMetadata = sanitizeActivityMetadata(metadata);

        const activity = await WorkspaceActivity.create({
          workspaceId,
          actorId: actorId || null,
          type,
          metadata: sanitizedMetadata,
          deletedAt: null,
        });

        return activity;
      } catch (err) {
        activityLogger.error(
          {
            err: { message: err?.message, name: err?.name, code: err?.code },
            workspaceId,
            actorId,
            type,
          },
          'Failed to record workspace activity',
        );
        return null;
      }
    },

    async listActivities(workspaceId, userId, query = {}) {
      await assertActiveWorkspaceMember(workspaceId, userId);

      const page = Math.max(Number(query.page) || 1, 1);
      const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
      const skip = (page - 1) * limit;

      const filter = {
        workspaceId,
        deletedAt: null,
      };

      if (query.type && typeof query.type === 'string' && query.type.trim()) {
        filter.type = query.type.trim();
      }

      const [activities, total] = await Promise.all([
        WorkspaceActivity.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .populate('actorId', 'name avatarUrl')
          .lean(),
        WorkspaceActivity.countDocuments(filter),
      ]);

      const totalPages = Math.ceil(total / limit) || 1;

      return {
        activities: activities.map(formatActivity),
        pagination: {
          page,
          limit,
          total,
          totalPages,
        },
      };
    },
  };
}

export const defaultActivityService = createActivityService();

