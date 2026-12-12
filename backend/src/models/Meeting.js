import mongoose from 'mongoose';

export const MEETING_STATUSES = ['scheduled', 'live', 'ended'];
export const MEETING_SUMMARY_STATUSES = ['pending', 'processing', 'completed', 'failed'];

const meetingSchema = new mongoose.Schema(
  {
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 150,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: MEETING_STATUSES,
      default: 'scheduled',
      index: true,
    },
    scheduledStartAt: {
      type: Date,
      default: null,
    },
    scheduledEndAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    endedAt: {
      type: Date,
      default: null,
    },
    recordingEnabled: {
      type: Boolean,
      default: false,
    },
    transcriptEnabled: {
      type: Boolean,
      default: false,
    },
    summaryStatus: {
      type: String,
      enum: MEETING_SUMMARY_STATUSES,
      default: 'pending',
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

// Compound query index for workspace listing and filtering
meetingSchema.index({ workspaceId: 1, deletedAt: 1, scheduledStartAt: 1 });

// Compound index for status lookups
meetingSchema.index({ workspaceId: 1, status: 1 });

export const Meeting =
  mongoose.models.Meeting ?? mongoose.model('Meeting', meetingSchema);
