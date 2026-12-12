import mongoose from 'mongoose';

const messageSchema = new mongoose.Schema({
  workspaceId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Workspace',
    required: true,
    index: true,
  },
  channel: {
    type: String,
    enum: ['workspace', 'meeting'],
    default: 'workspace',
    required: true,
  },
  senderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  content: {
    type: String,
    required: true,
    trim: true,
    maxlength: 5000,
  },
  metadata: {
    type: {
      type: String,
      enum: ['text', 'system', 'file', 'task-link'],
      default: 'text',
    },
    mentionIds: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }],
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      default: null,
    },
  },
  deletedAt: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
});

messageSchema.index({ workspaceId: 1, channel: 1, createdAt: 1 });

export const Message = mongoose.models.Message
  ?? mongoose.model('Message', messageSchema);

