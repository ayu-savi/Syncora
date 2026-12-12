import mongoose from 'mongoose';

export const PARTICIPANT_ROLES = ['host', 'participant'];

const meetingParticipantSchema = new mongoose.Schema(
  {
    meetingId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Meeting',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    displayName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    role: {
      type: String,
      enum: PARTICIPANT_ROLES,
      default: 'participant',
    },
    joinedAt: {
      type: Date,
      required: true,
      default: Date.now,
    },
    leftAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

// Compound index on meetingId, userId, leftAt to support lookup of active attendance records
meetingParticipantSchema.index({ meetingId: 1, userId: 1, leftAt: 1 });

// Compound index on meetingId, joinedAt descending for attendance history order
meetingParticipantSchema.index({ meetingId: 1, joinedAt: -1 });

export const MeetingParticipant =
  mongoose.models.MeetingParticipant ??
  mongoose.model('MeetingParticipant', meetingParticipantSchema);
