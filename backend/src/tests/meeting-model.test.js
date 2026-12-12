import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';

const [
  { connectDatabase, disconnectDatabase },
  { Meeting, MEETING_STATUSES, MEETING_SUMMARY_STATUSES },
  { MeetingParticipant, PARTICIPANT_ROLES },
  {
    createScheduledMeetingSchema,
    createInstantMeetingSchema,
    updateMeetingMetadataSchema,
    listMeetingsQuerySchema,
    meetingIdParamsSchema,
    PRIVILEGED_MEETING_FIELDS,
  },
] = await Promise.all([
  import('../config/database.js'),
  import('../models/Meeting.js'),
  import('../models/MeetingParticipant.js'),
  import('../validators/meetingValidator.js'),
]);

let mongoServer;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-meeting-model-test'));
  await Promise.all([
    Meeting.init(),
    MeetingParticipant.init(),
  ]);
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await MeetingParticipant.deleteMany({});
  await Meeting.deleteMany({});
});

// ---------------------------------------------------------------------------
// Meeting Model Tests
// ---------------------------------------------------------------------------

test('Meeting model: document creation with defaults and valid fields', async () => {
  const workspaceId = new mongoose.Types.ObjectId();
  const createdBy = new mongoose.Types.ObjectId();

  const meeting = await Meeting.create({
    workspaceId,
    title: '  Sprint Planning  ',
    createdBy,
  });

  assert.ok(meeting._id);
  assert.equal(meeting.workspaceId.toString(), workspaceId.toString());
  assert.equal(meeting.createdBy.toString(), createdBy.toString());
  assert.equal(meeting.title, 'Sprint Planning'); // trimmed
  assert.equal(meeting.description, '');
  assert.equal(meeting.status, 'scheduled');
  assert.equal(meeting.scheduledStartAt, null);
  assert.equal(meeting.scheduledEndAt, null);
  assert.equal(meeting.startedAt, null);
  assert.equal(meeting.endedAt, null);
  assert.equal(meeting.recordingEnabled, false);
  assert.equal(meeting.transcriptEnabled, false);
  assert.equal(meeting.summaryStatus, 'pending');
  assert.equal(meeting.deletedAt, null);
  assert.ok(meeting.createdAt instanceof Date);
  assert.ok(meeting.updatedAt instanceof Date);
});

test('Meeting model: validation failures for missing required fields', async () => {
  const validId = new mongoose.Types.ObjectId();

  // Missing title
  await assert.rejects(
    () => Meeting.create({ workspaceId: validId, createdBy: validId }),
    /Path `title` is required/,
  );

  // Missing workspaceId
  await assert.rejects(
    () => Meeting.create({ title: 'Test', createdBy: validId }),
    /Path `workspaceId` is required/,
  );

  // Missing createdBy
  await assert.rejects(
    () => Meeting.create({ title: 'Test', workspaceId: validId }),
    /Path `createdBy` is required/,
  );
});

test('Meeting model: title length constraint (> 150 chars rejected)', async () => {
  const validId = new mongoose.Types.ObjectId();

  await assert.rejects(
    () =>
      Meeting.create({
        title: 'A'.repeat(151),
        workspaceId: validId,
        createdBy: validId,
      }),
    /longer than the maximum allowed length/,
  );
});

test('Meeting model: status enum enforcement', async () => {
  const validId = new mongoose.Types.ObjectId();

  // Verify all exported valid statuses can be saved
  for (const status of MEETING_STATUSES) {
    const meeting = await Meeting.create({
      title: `Meeting for ${status}`,
      workspaceId: validId,
      createdBy: validId,
      status,
    });
    assert.equal(meeting.status, status);
  }

  // Invalid status rejected
  await assert.rejects(
    () =>
      Meeting.create({
        title: 'Invalid Status Meeting',
        workspaceId: validId,
        createdBy: validId,
        status: 'in_progress',
      }),
    /is not a valid enum value for path `status`/,
  );
});

test('Meeting model: summaryStatus enum enforcement', async () => {
  const validId = new mongoose.Types.ObjectId();

  // Verify all exported valid summary statuses can be saved
  for (const summaryStatus of MEETING_SUMMARY_STATUSES) {
    const meeting = await Meeting.create({
      title: `Meeting for ${summaryStatus}`,
      workspaceId: validId,
      createdBy: validId,
      summaryStatus,
    });
    assert.equal(meeting.summaryStatus, summaryStatus);
  }

  // Invalid summary status rejected
  await assert.rejects(
    () =>
      Meeting.create({
        title: 'Invalid Summary Meeting',
        workspaceId: validId,
        createdBy: validId,
        summaryStatus: 'done',
      }),
    /is not a valid enum value for path `summaryStatus`/,
  );
});

test('Meeting model: compound indexes exist on schema and collection', async () => {
  // Schema indexes
  const schemaIndexes = Meeting.schema.indexes();
  const hasListingCompound = schemaIndexes.some(
    ([fields]) =>
      fields.workspaceId === 1 &&
      fields.deletedAt === 1 &&
      fields.scheduledStartAt === 1,
  );
  assert.ok(hasListingCompound, 'Missing { workspaceId: 1, deletedAt: 1, scheduledStartAt: 1 } compound index');

  const hasStatusCompound = schemaIndexes.some(
    ([fields]) => fields.workspaceId === 1 && fields.status === 1,
  );
  assert.ok(hasStatusCompound, 'Missing { workspaceId: 1, status: 1 } compound index');

  // Collection indexes in MongoDB
  const collectionIndexes = await Meeting.collection.indexes();
  const indexNames = collectionIndexes.map((idx) => idx.name);

  assert.ok(
    indexNames.includes('workspaceId_1_deletedAt_1_scheduledStartAt_1'),
    'MongoDB collection missing workspaceId_1_deletedAt_1_scheduledStartAt_1',
  );
  assert.ok(
    indexNames.includes('workspaceId_1_status_1'),
    'MongoDB collection missing workspaceId_1_status_1',
  );
});

// ---------------------------------------------------------------------------
// MeetingParticipant Model Tests
// ---------------------------------------------------------------------------

test('MeetingParticipant model: creation with valid fields and defaults', async () => {
  const meetingId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();

  const participant = await MeetingParticipant.create({
    meetingId,
    userId,
    displayName: '  Alice Engineer  ',
  });

  assert.ok(participant._id);
  assert.equal(participant.meetingId.toString(), meetingId.toString());
  assert.equal(participant.userId.toString(), userId.toString());
  assert.equal(participant.displayName, 'Alice Engineer'); // trimmed
  assert.equal(participant.role, 'participant'); // default
  assert.ok(participant.joinedAt instanceof Date);
  assert.equal(participant.leftAt, null);
  assert.ok(participant.createdAt instanceof Date);
  assert.ok(participant.updatedAt instanceof Date);
});

test('MeetingParticipant model: guest support with null userId', async () => {
  const meetingId = new mongoose.Types.ObjectId();

  const guest = await MeetingParticipant.create({
    meetingId,
    displayName: 'Guest Contributor',
  });

  assert.ok(guest._id);
  assert.equal(guest.userId, null);
  assert.equal(guest.displayName, 'Guest Contributor');
});

test('MeetingParticipant model: validation failures for missing required fields', async () => {
  const validId = new mongoose.Types.ObjectId();

  // Missing meetingId
  await assert.rejects(
    () => MeetingParticipant.create({ displayName: 'Bob' }),
    /Path `meetingId` is required/,
  );

  // Missing displayName
  await assert.rejects(
    () => MeetingParticipant.create({ meetingId: validId }),
    /Path `displayName` is required/,
  );
});

test('MeetingParticipant model: role enum enforcement', async () => {
  const meetingId = new mongoose.Types.ObjectId();

  for (const role of PARTICIPANT_ROLES) {
    const p = await MeetingParticipant.create({
      meetingId,
      displayName: `User ${role}`,
      role,
    });
    assert.equal(p.role, role);
  }

  await assert.rejects(
    () =>
      MeetingParticipant.create({
        meetingId,
        displayName: 'Invalid Role User',
        role: 'moderator',
      }),
    /is not a valid enum value for path `role`/,
  );
});

test('MeetingParticipant model: allows multiple attendance sessions for rejoining user', async () => {
  const meetingId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();

  // First session
  const session1 = await MeetingParticipant.create({
    meetingId,
    userId,
    displayName: 'Alice',
    joinedAt: new Date('2026-11-01T10:00:00Z'),
    leftAt: new Date('2026-11-01T10:30:00Z'),
  });

  // Second session (rejoining after leaving)
  const session2 = await MeetingParticipant.create({
    meetingId,
    userId,
    displayName: 'Alice',
    joinedAt: new Date('2026-11-01T10:45:00Z'),
    leftAt: null,
  });

  assert.ok(session1._id);
  assert.ok(session2._id);
  assert.notEqual(session1._id.toString(), session2._id.toString());

  const activeSessions = await MeetingParticipant.find({
    meetingId,
    userId,
    leftAt: null,
  });
  assert.equal(activeSessions.length, 1);
  assert.equal(activeSessions[0]._id.toString(), session2._id.toString());
});

test('MeetingParticipant model: compound indexes exist on schema and collection', async () => {
  const schemaIndexes = MeetingParticipant.schema.indexes();

  const hasActiveAttendanceCompound = schemaIndexes.some(
    ([fields]) =>
      fields.meetingId === 1 && fields.userId === 1 && fields.leftAt === 1,
  );
  assert.ok(hasActiveAttendanceCompound, 'Missing { meetingId: 1, userId: 1, leftAt: 1 } compound index');

  const hasHistoryCompound = schemaIndexes.some(
    ([fields]) => fields.meetingId === 1 && fields.joinedAt === -1,
  );
  assert.ok(hasHistoryCompound, 'Missing { meetingId: 1, joinedAt: -1 } compound index');

  const collectionIndexes = await MeetingParticipant.collection.indexes();
  const indexNames = collectionIndexes.map((idx) => idx.name);

  assert.ok(
    indexNames.includes('meetingId_1_userId_1_leftAt_1'),
    'MongoDB collection missing meetingId_1_userId_1_leftAt_1',
  );
  assert.ok(
    indexNames.includes('meetingId_1_joinedAt_-1'),
    'MongoDB collection missing meetingId_1_joinedAt_-1',
  );
});

// ---------------------------------------------------------------------------
// Validator Tests: createScheduledMeetingSchema
// ---------------------------------------------------------------------------

test('createScheduledMeetingSchema: valid input with ISO strings passes', () => {
  const parsed = createScheduledMeetingSchema.parse({
    title: '  Sprint Planning 42  ',
    description: 'Quarterly review and planning',
    scheduledStartAt: '2026-11-01T10:00:00.000Z',
    scheduledEndAt: '2026-11-01T11:00:00.000Z',
    recordingEnabled: true,
    transcriptEnabled: true,
  });

  assert.equal(parsed.title, 'Sprint Planning 42');
  assert.equal(parsed.description, 'Quarterly review and planning');
  assert.ok(parsed.scheduledStartAt instanceof Date);
  assert.ok(parsed.scheduledEndAt instanceof Date);
  assert.equal(parsed.recordingEnabled, true);
  assert.equal(parsed.transcriptEnabled, true);
});

test('createScheduledMeetingSchema: valid input with Date instances passes', () => {
  const start = new Date('2026-11-01T10:00:00Z');
  const end = new Date('2026-11-01T11:30:00Z');

  const parsed = createScheduledMeetingSchema.parse({
    title: 'Architecture Review',
    scheduledStartAt: start,
    scheduledEndAt: end,
  });

  assert.equal(parsed.title, 'Architecture Review');
  assert.equal(parsed.scheduledStartAt.getTime(), start.getTime());
  assert.equal(parsed.scheduledEndAt.getTime(), end.getTime());
  assert.equal(parsed.recordingEnabled, false);
  assert.equal(parsed.transcriptEnabled, false);
  assert.equal(parsed.description, '');
});

test('createScheduledMeetingSchema: accepts explicit timezone offsets such as +05:30', () => {
  const parsed = createScheduledMeetingSchema.parse({
    title: 'Timezone Offset Meeting',
    scheduledStartAt: '2026-11-01T15:30:00+05:30',
    scheduledEndAt: '2026-11-01T17:00:00+05:30',
  });

  assert.ok(parsed.scheduledStartAt instanceof Date);
  assert.ok(parsed.scheduledEndAt instanceof Date);
  // 15:30:00+05:30 is 10:00:00 UTC
  assert.equal(parsed.scheduledStartAt.toISOString(), '2026-11-01T10:00:00.000Z');
  // 17:00:00+05:30 is 11:30:00 UTC
  assert.equal(parsed.scheduledEndAt.toISOString(), '2026-11-01T11:30:00.000Z');
});

test('createScheduledMeetingSchema: missing scheduledStartAt fails', () => {
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Meeting without start date',
      }),
    /Scheduled start time is required/,
  );
});

test('createScheduledMeetingSchema: invalid scheduledStartAt fails', () => {
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Meeting with invalid start',
        scheduledStartAt: 'not-a-valid-date-string',
      }),
    /Invalid scheduled start date/,
  );
});

test('createScheduledMeetingSchema: rejects timestamps without explicit timezone information', () => {
  // Lacks Z or timezone offset
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Meeting without timezone',
        scheduledStartAt: '2026-11-01T10:00:00',
      }),
    /Invalid scheduled start date/,
  );

  // scheduledEndAt lacks timezone
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Meeting with end date lacking timezone',
        scheduledStartAt: '2026-11-01T10:00:00Z',
        scheduledEndAt: '2026-11-01T11:00:00',
      }),
    /Invalid scheduled end date/,
  );
});

test('createScheduledMeetingSchema: scheduledEndAt before or equal to scheduledStartAt fails', () => {
  // End date before start date
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Backward meeting',
        scheduledStartAt: '2026-11-01T11:00:00Z',
        scheduledEndAt: '2026-11-01T10:00:00Z',
      }),
    /Scheduled end time must be after scheduled start time/,
  );

  // End date equal to start date
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'Zero duration meeting',
        scheduledStartAt: '2026-11-01T10:00:00Z',
        scheduledEndAt: '2026-11-01T10:00:00Z',
      }),
    /Scheduled end time must be after scheduled start time/,
  );
});

test('createScheduledMeetingSchema: title constraints (empty, whitespace, >150 chars)', () => {
  const validStart = '2026-11-01T10:00:00Z';

  // Missing title
  assert.throws(
    () => createScheduledMeetingSchema.parse({ scheduledStartAt: validStart }),
    /Meeting title is required/,
  );

  // Whitespace title
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: '   ',
        scheduledStartAt: validStart,
      }),
    /Meeting title is required/,
  );

  // Title exceeding 150 chars
  assert.throws(
    () =>
      createScheduledMeetingSchema.parse({
        title: 'X'.repeat(151),
        scheduledStartAt: validStart,
      }),
    /Title cannot exceed 150 characters/,
  );
});

// ---------------------------------------------------------------------------
// Validator Tests: createInstantMeetingSchema
// ---------------------------------------------------------------------------

test('createInstantMeetingSchema: valid input passes with defaults', () => {
  const parsed = createInstantMeetingSchema.parse({
    title: 'Ad-hoc sync',
  });

  assert.equal(parsed.title, 'Ad-hoc sync');
  assert.equal(parsed.description, '');
  assert.equal(parsed.recordingEnabled, false);
  assert.equal(parsed.transcriptEnabled, false);
});

test('createInstantMeetingSchema: missing title fails', () => {
  assert.throws(
    () => createInstantMeetingSchema.parse({}),
    /Meeting title is required/,
  );
  assert.throws(
    () => createInstantMeetingSchema.parse({ title: '   ' }),
    /Meeting title is required/,
  );
});

// ---------------------------------------------------------------------------
// Validator Tests: updateMeetingMetadataSchema
// ---------------------------------------------------------------------------

test('updateMeetingMetadataSchema: valid metadata updates pass', () => {
  // Title update
  const p1 = updateMeetingMetadataSchema.parse({ title: 'Renamed Meeting' });
  assert.equal(p1.title, 'Renamed Meeting');

  // Dates update
  const p2 = updateMeetingMetadataSchema.parse({
    scheduledStartAt: '2026-11-02T10:00:00Z',
    scheduledEndAt: '2026-11-02T11:00:00Z',
  });
  assert.ok(p2.scheduledStartAt instanceof Date);
  assert.ok(p2.scheduledEndAt instanceof Date);

  // Toggles update
  const p3 = updateMeetingMetadataSchema.parse({
    recordingEnabled: true,
    transcriptEnabled: false,
  });
  assert.equal(p3.recordingEnabled, true);
  assert.equal(p3.transcriptEnabled, false);
});

test('updateMeetingMetadataSchema: empty update payload fails', () => {
  assert.throws(
    () => updateMeetingMetadataSchema.parse({}),
    /At least one field to update must be provided/,
  );
});

test('updateMeetingMetadataSchema: end date before start date fails', () => {
  assert.throws(
    () =>
      updateMeetingMetadataSchema.parse({
        scheduledStartAt: '2026-11-02T14:00:00Z',
        scheduledEndAt: '2026-11-02T13:00:00Z',
      }),
    /Scheduled end time must be after scheduled start time/,
  );
});

test('updateMeetingMetadataSchema: rejects timestamps without explicit timezone', () => {
  assert.throws(
    () =>
      updateMeetingMetadataSchema.parse({
        scheduledStartAt: '2026-11-02T14:00:00',
      }),
    /Invalid scheduled start date/,
  );

  assert.throws(
    () =>
      updateMeetingMetadataSchema.parse({
        scheduledEndAt: '2026-11-02T14:00:00',
      }),
    /Invalid scheduled end date/,
  );
});

test('updateMeetingMetadataSchema: strict rejection of privileged fields', () => {
  for (const field of PRIVILEGED_MEETING_FIELDS) {
    assert.throws(
      () =>
        updateMeetingMetadataSchema.parse({
          title: 'Attempted Privileged Mutation',
          [field]: 'malicious-value',
        }),
      /Unrecognized key/,
      `Failed to reject privileged field: ${field}`,
    );
  }

  // Also rejects random arbitrary properties
  assert.throws(
    () =>
      updateMeetingMetadataSchema.parse({
        title: 'Meeting',
        extraField: 12345,
      }),
    /Unrecognized key/,
  );
});

// ---------------------------------------------------------------------------
// Validator Tests: listMeetingsQuerySchema
// ---------------------------------------------------------------------------

test('listMeetingsQuerySchema: defaults and valid inputs pass', () => {
  const defaults = listMeetingsQuerySchema.parse({});
  assert.equal(defaults.page, 1);
  assert.equal(defaults.limit, 20);
  assert.equal(defaults.status, undefined);
  assert.equal(defaults.from, undefined);
  assert.equal(defaults.to, undefined);

  const full = listMeetingsQuerySchema.parse({
    page: '3',
    limit: '50',
    status: 'scheduled',
    from: '2026-11-01T00:00:00Z',
    to: '2026-11-30T23:59:59Z',
  });
  assert.equal(full.page, 3);
  assert.equal(full.limit, 50);
  assert.equal(full.status, 'scheduled');
  assert.ok(full.from instanceof Date);
  assert.ok(full.to instanceof Date);
});

test('listMeetingsQuerySchema: accepts explicit timezone offsets such as +05:30', () => {
  const parsed = listMeetingsQuerySchema.parse({
    from: '2026-11-01T05:30:00+05:30',
    to: '2026-11-30T23:59:59+05:30',
  });
  assert.ok(parsed.from instanceof Date);
  assert.ok(parsed.to instanceof Date);
  assert.equal(parsed.from.toISOString(), '2026-11-01T00:00:00.000Z');
});

test('listMeetingsQuerySchema: boundary validations (page, limit, status, date order)', () => {
  // Page < 1
  assert.throws(
    () => listMeetingsQuerySchema.parse({ page: 0 }),
    /Page must be at least 1/,
  );

  // Limit < 1
  assert.throws(
    () => listMeetingsQuerySchema.parse({ limit: 0 }),
    /Limit must be at least 1/,
  );

  // Limit > 100
  assert.throws(
    () => listMeetingsQuerySchema.parse({ limit: 101 }),
    /Limit cannot exceed 100/,
  );

  // Invalid status
  assert.throws(
    () => listMeetingsQuerySchema.parse({ status: 'unknown' }),
    /Status must be scheduled, live, or ended/,
  );

  // Invalid date format
  assert.throws(
    () => listMeetingsQuerySchema.parse({ from: 'not-a-date' }),
    /Invalid date format/,
  );

  // Missing timezone in date format
  assert.throws(
    () => listMeetingsQuerySchema.parse({ from: '2026-11-01T00:00:00' }),
    /Invalid date format/,
  );
  assert.throws(
    () => listMeetingsQuerySchema.parse({ to: '2026-11-30T23:59:59' }),
    /Invalid date format/,
  );

  // To date before from date
  assert.throws(
    () =>
      listMeetingsQuerySchema.parse({
        from: '2026-11-30T00:00:00Z',
        to: '2026-11-01T00:00:00Z',
      }),
    /To date must be on or after from date/,
  );
});

// ---------------------------------------------------------------------------
// Validator Tests: meetingIdParamsSchema
// ---------------------------------------------------------------------------

test('meetingIdParamsSchema: validates MongoDB ObjectIds', () => {
  const validWorkspaceId = new mongoose.Types.ObjectId().toString();
  const validMeetingId = new mongoose.Types.ObjectId().toString();

  const parsed = meetingIdParamsSchema.parse({
    workspaceId: validWorkspaceId,
    meetingId: validMeetingId,
  });
  assert.equal(parsed.workspaceId, validWorkspaceId);
  assert.equal(parsed.meetingId, validMeetingId);

  // Invalid workspaceId
  assert.throws(
    () =>
      meetingIdParamsSchema.parse({
        workspaceId: 'invalid-id',
        meetingId: validMeetingId,
      }),
    /Workspace ID is invalid/,
  );

  // Invalid meetingId
  assert.throws(
    () =>
      meetingIdParamsSchema.parse({
        workspaceId: validWorkspaceId,
        meetingId: '123',
      }),
    /Meeting ID is invalid/,
  );
});
