import mongoose from 'mongoose';

export const TASK_STATUSES = ['todo', 'in_progress', 'done', 'blocked'];
export const TASK_PRIORITIES = ['low', 'medium', 'high'];
export const TASK_SOURCES = ['manual', 'ai-generated', 'meeting-linked'];

const taskSchema = new mongoose.Schema(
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
      maxlength: 200,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 10000,
    },
    status: {
      type: String,
      enum: TASK_STATUSES,
      default: 'todo',
    },
    priority: {
      type: String,
      enum: TASK_PRIORITIES,
      default: 'medium',
    },
    assigneeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    dueDate: {
      type: Date,
      default: null,
    },
    source: {
      type: String,
      enum: TASK_SOURCES,
      default: 'manual',
    },
    sourceMeetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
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

taskSchema.index({ workspaceId: 1, deletedAt: 1, status: 1, assigneeId: 1 });
taskSchema.index({ workspaceId: 1, deletedAt: 1, updatedAt: -1 });
taskSchema.index({ workspaceId: 1, deletedAt: 1, sourceMeetingId: 1 });

export const Task = mongoose.models.Task ?? mongoose.model('Task', taskSchema);

