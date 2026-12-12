import mongoose from 'mongoose';

const workspaceActivitySchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    type: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
      index: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({}),
    },
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// Compound index for efficient newest-first activity queries with soft-delete filter
workspaceActivitySchema.index({ workspaceId: 1, deletedAt: 1, createdAt: -1 });

export const WorkspaceActivity =
  mongoose.models.WorkspaceActivity ??
  mongoose.model('WorkspaceActivity', workspaceActivitySchema);

