import mongoose from 'mongoose';

const fileRecordSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    filename: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    storageKey: {
      type: String,
      required: true,
      unique: true,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 0,
    },
    visibility: {
      type: String,
      enum: ['private', 'workspace'],
      default: 'workspace',
    },
    linkedMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
    },
    sourceMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
      index: true,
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

fileRecordSchema.index({ workspaceId: 1, deletedAt: 1, createdAt: -1 });
fileRecordSchema.index({ workspaceId: 1, deletedAt: 1, sourceMeetingId: 1 });

export const FileRecord = mongoose.models.FileRecord ?? mongoose.model('FileRecord', fileRecordSchema);

