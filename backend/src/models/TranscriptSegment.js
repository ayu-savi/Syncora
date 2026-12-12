import mongoose from 'mongoose';

export const TRANSCRIPT_SOURCES = ['live', 'audio-upload', 'manual'];

const transcriptSegmentSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    speakerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    speakerName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    text: {
      type: String,
      required: true,
      trim: true,
      maxlength: 5000,
    },
    timestampMs: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    sequence: {
      type: Number,
      required: true,
      min: 1,
    },
    source: {
      type: String,
      enum: TRANSCRIPT_SOURCES,
      default: 'manual',
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

transcriptSegmentSchema.index({ meetingId: 1, sequence: 1 }, { unique: true });

export const TranscriptSegment =
  mongoose.models.TranscriptSegment ??
  mongoose.model('TranscriptSegment', transcriptSegmentSchema);
