import mongoose from 'mongoose';

export const INTELLIGENCE_STATUSES = ['idle', 'processing', 'ready', 'failed'];
export const ACTION_ITEM_STATUSES = ['pending', 'approved', 'dismissed'];
export const ACTION_ITEM_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const actionItemSchema = new mongoose.Schema(
  {
    itemId: {
      type: String,
      required: true,
      trim: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1500,
      default: '',
    },
    suggestedAssigneeName: {
      type: String,
      trim: true,
      maxlength: 120,
      default: null,
    },
    suggestedDueDate: {
      type: String,
      trim: true,
      maxlength: 40,
      default: null,
    },
    priority: {
      type: String,
      enum: ACTION_ITEM_PRIORITIES,
      default: 'medium',
    },
    status: {
      type: String,
      enum: ACTION_ITEM_STATUSES,
      default: 'pending',
    },
    linkedTaskId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Task',
      default: null,
    },
  },
  { _id: false },
);

const meetingIntelligenceSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      unique: true,
      index: true,
    },
    workspaceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: INTELLIGENCE_STATUSES,
      default: 'idle',
    },
    summary: {
      type: String,
      trim: true,
      default: '',
    },
    keyPoints: {
      type: [String],
      default: () => [],
    },
    decisions: {
      type: [String],
      default: () => [],
    },
    actionItems: {
      type: [actionItemSchema],
      default: () => [],
    },
    provider: {
      type: String,
      trim: true,
      default: '',
    },
    model: {
      type: String,
      trim: true,
      default: '',
    },
    errorMessage: {
      type: String,
      trim: true,
      default: '',
    },
    generatedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

export const MeetingIntelligence =
  mongoose.models.MeetingIntelligence ??
  mongoose.model('MeetingIntelligence', meetingIntelligenceSchema);
