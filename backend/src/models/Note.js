import mongoose from 'mongoose';

const noteSchema = new mongoose.Schema({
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
  content: {
    type: String,
    default: '',
    trim: true,
    maxlength: 50000,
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
  tags: {
    type: [{
      type: String,
      trim: true,
      maxlength: 50,
    }],
    default: [],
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
}, {
  timestamps: true,
});

noteSchema.index({ workspaceId: 1, deletedAt: 1, updatedAt: -1 });
noteSchema.index({ workspaceId: 1, deletedAt: 1, sourceMeetingId: 1 });

export const Note = mongoose.models.Note
  ?? mongoose.model('Note', noteSchema);

