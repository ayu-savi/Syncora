import mongoose from 'mongoose';

const settingsSchema = new mongoose.Schema({
  isPublic: {
    type: Boolean,
    default: false,
  },
  allowGuestAccess: {
    type: Boolean,
    default: false,
  },
  defaultMeetingPermissions: String,
}, {
  _id: false,
});

const workspaceSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
    minlength: 1,
    maxlength: 100,
  },
  slug: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
    maxlength: 120,
  },
  description: {
    type: String,
    trim: true,
    maxlength: 500,
    default: '',
  },
  settings: {
    type: settingsSchema,
    default: () => ({}),
  },
  deletedAt: {
    type: Date,
    default: null,
  },
}, {
  timestamps: true,
});

export const Workspace = mongoose.models.Workspace
  ?? mongoose.model('Workspace', workspaceSchema);
