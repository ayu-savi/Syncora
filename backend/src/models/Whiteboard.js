import mongoose from 'mongoose';

const whiteboardSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
      maxlength: 200,
      default: 'Workspace Whiteboard',
    },
    state: {
      type: mongoose.Schema.Types.Mixed,
      default: () => ({ elements: [], appState: {} }),
    },
    version: {
      type: Number,
      default: 1,
      min: 1,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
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

whiteboardSchema.index({ workspaceId: 1, deletedAt: 1, updatedAt: -1 });

export const Whiteboard = mongoose.models.Whiteboard
  ?? mongoose.model('Whiteboard', whiteboardSchema);

