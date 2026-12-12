import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'meeting-room-test-secret-at-least-32-chars-long';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Meeting },
  { MeetingParticipant },
  { User },
  { Workspace },
  { WorkspaceMember },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Meeting.js'),
  import('../models/MeetingParticipant.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
]);

const testPassword = 'correct horse battery staple';
let mongoServer;

async function registerUser(email, name = 'Test User') {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password: testPassword });
  assert.equal(response.status, 201);
  return {
    accessToken: response.body.data.accessToken,
    user: response.body.data.user,
  };
}

function authorizedRequest(method, path, accessToken) {
  return request(app)[method](path).set('Authorization', `Bearer ${accessToken}`);
}

async function createFixture() {
  const owner = await registerUser(`owner_${Date.now()}_${Math.random()}@example.com`, 'Meeting Owner');
  const member = await registerUser(`member_${Date.now()}_${Math.random()}@example.com`, 'Meeting Member');
  const outsider = await registerUser(`outsider_${Date.now()}_${Math.random()}@example.com`, 'Outsider');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Meeting Room Test Workspace' });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  // Add member to workspace
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: member.user.email, role: 'member' });

  return { owner, member, outsider, workspaceId };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());
});

after(async () => {
  await disconnectDatabase();
  await mongoServer?.stop();
});

beforeEach(async () => {
  await Promise.all([
    Meeting.deleteMany({}),
    MeetingParticipant.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    User.deleteMany({}),
  ]);
});

test('Meeting Room Foundation — Join, Leave, Lifecycle, and Authorization', async (t) => {
  await t.test('active member joins live meeting and attendance is recorded with leftAt null', async () => {
    const { owner, member, workspaceId } = await createFixture();

    // Create instant meeting (starts live)
    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Live Sprint Sync' });
    assert.equal(createRes.status, 201);
    const meetingId = createRes.body.data.meeting._id;

    // Member joins live meeting
    const joinRes = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.success, true);
    assert.equal(joinRes.body.data.meeting.status, 'live');
    assert.equal(joinRes.body.data.participant.role, 'participant');
    assert.equal(joinRes.body.data.participant.leftAt, null);

    // Verify database record
    const pRecord = await MeetingParticipant.findOne({ meetingId, userId: member.user.id, leftAt: null });
    assert.ok(pRecord);
    assert.equal(pRecord.displayName, 'Meeting Member');
  });

  await t.test('duplicate join returns existing active participant record without creating duplicates', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Duplicate Join Test' });
    const meetingId = createRes.body.data.meeting._id;

    // First join
    const join1 = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(join1.status, 200);
    const partId1 = join1.body.data.participant._id;

    // Second join (duplicate join protection)
    const join2 = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(join2.status, 200);
    const partId2 = join2.body.data.participant._id;

    assert.equal(partId1, partId2);

    const count = await MeetingParticipant.countDocuments({ meetingId, userId: member.user.id });
    assert.equal(count, 1);
  });

  await t.test('leaving a meeting sets leftAt timestamp and is safe to repeat', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Leave Test' });
    const meetingId = createRes.body.data.meeting._id;

    await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);

    // Leave meeting
    const leaveRes = await authorizedRequest('post', `/api/meetings/${meetingId}/leave`, member.accessToken);
    assert.equal(leaveRes.status, 200);
    assert.equal(leaveRes.body.success, true);

    const pRecord = await MeetingParticipant.findOne({ meetingId, userId: member.user.id });
    assert.ok(pRecord.leftAt instanceof Date);

    // Leaving again is safe
    const leave2 = await authorizedRequest('post', `/api/meetings/${meetingId}/leave`, member.accessToken);
    assert.equal(leave2.status, 200);
  });

  await t.test('regular attendee cannot join a scheduled meeting before it is live', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const futureStart = new Date(Date.now() + 3600 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 7200 * 1000).toISOString();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Upcoming Planning', scheduledStartAt: futureStart, scheduledEndAt: futureEnd });
    assert.equal(createRes.status, 201);
    const meetingId = createRes.body.data.meeting._id;

    // Member attempts to join scheduled meeting
    const joinRes = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(joinRes.status, 400);
    assert.equal(joinRes.body.error.code, 'MEETING_NOT_STARTED');
  });

  await t.test('host joining scheduled meeting starts the meeting and transitions to live', async () => {
    const { owner, workspaceId } = await createFixture();

    const futureStart = new Date(Date.now() + 3600 * 1000).toISOString();
    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Host Started Planning', scheduledStartAt: futureStart });
    const meetingId = createRes.body.data.meeting._id;

    // Host joins scheduled meeting
    const joinRes = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, owner.accessToken);
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.body.data.meeting.status, 'live');
    assert.ok(joinRes.body.data.meeting.startedAt);

    // Verify DB
    const mDoc = await Meeting.findById(meetingId);
    assert.equal(mDoc.status, 'live');
  });

  await t.test('joining an ended meeting is rejected as terminal state', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Ended Meeting Test' });
    const meetingId = createRes.body.data.meeting._id;

    // End meeting
    await authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken)
      .send({ status: 'ended' });

    // Try to join ended meeting
    const joinRes = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(joinRes.status, 400);
    assert.equal(joinRes.body.error.code, 'MEETING_ENDED');
  });

  await t.test('outsider receives 404 on join and leave (anti-enumeration isolation)', async () => {
    const { owner, outsider, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Private Room' });
    const meetingId = createRes.body.data.meeting._id;

    const joinRes = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, outsider.accessToken);
    assert.equal(joinRes.status, 404);
    assert.equal(joinRes.body.error.code, 'NOT_FOUND');

    const leaveRes = await authorizedRequest('post', `/api/meetings/${meetingId}/leave`, outsider.accessToken);
    assert.equal(leaveRes.status, 404);
  });

  await t.test('host ending a meeting closes all active participant sessions with leftAt endedAt', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Session Closure Test' });
    const meetingId = createRes.body.data.meeting._id;

    // Member joins
    await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);

    // Host ends meeting
    const endRes = await authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken)
      .send({ status: 'ended' });
    assert.equal(endRes.status, 200);
    const endedAt = new Date(endRes.body.data.meeting.endedAt);

    // Verify all active records closed
    const openRecords = await MeetingParticipant.find({ meetingId, leftAt: null });
    assert.equal(openRecords.length, 0);

    const allRecords = await MeetingParticipant.find({ meetingId });
    assert.equal(allRecords.length, 2); // Host + Member
    for (const r of allRecords) {
      assert.equal(r.leftAt.toISOString(), endedAt.toISOString());
    }
  });

  await t.test('participant can leave and rejoin creating a new active attendance record while preserving history', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Rejoin Flow Test' });
    const meetingId = createRes.body.data.meeting._id;

    // 1. First join
    const join1 = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(join1.status, 200);
    const session1Id = join1.body.data.participant._id;

    // 2. Leave
    const leaveRes = await authorizedRequest('post', `/api/meetings/${meetingId}/leave`, member.accessToken);
    assert.equal(leaveRes.status, 200);

    const leftRecord = await MeetingParticipant.findById(session1Id);
    assert.ok(leftRecord.leftAt instanceof Date);

    // 3. Rejoin
    const join2 = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
    assert.equal(join2.status, 200);
    const session2Id = join2.body.data.participant._id;
    assert.notEqual(session1Id, session2Id);
    assert.equal(join2.body.data.participant.leftAt, null);

    // Verify 2 participant history records exist for member
    const memberRecords = await MeetingParticipant.find({ meetingId, userId: member.user.id }).sort({ joinedAt: 1 });
    assert.equal(memberRecords.length, 2);
    assert.ok(memberRecords[0].leftAt);
    assert.equal(memberRecords[1].leftAt, null);
  });

  await t.test('simultaneous meeting-end and participant-leave execute safely without error', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Simultaneous End and Leave' });
    const meetingId = createRes.body.data.meeting._id;

    // Member joins
    await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);

    // Host ends meeting and member leaves concurrently
    const [endRes, leaveRes] = await Promise.all([
      authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken)
        .send({ status: 'ended' }),
      authorizedRequest('post', `/api/meetings/${meetingId}/leave`, member.accessToken),
    ]);

    assert.equal(endRes.status, 200);
    assert.equal(leaveRes.status, 200);

    // Verify all active records closed and meeting status is ended
    const meeting = await Meeting.findById(meetingId);
    assert.equal(meeting.status, 'ended');

    const openRecords = await MeetingParticipant.find({ meetingId, leftAt: null });
    assert.equal(openRecords.length, 0);
  });

  await t.test('repeated join and leave operations do not corrupt attendance history', async () => {
    const { owner, member, workspaceId } = await createFixture();

    const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken)
      .send({ title: 'Repeated Join Leave Test' });
    const meetingId = createRes.body.data.meeting._id;

    for (let i = 0; i < 3; i++) {
      const join = await authorizedRequest('post', `/api/meetings/${meetingId}/join`, member.accessToken);
      assert.equal(join.status, 200);
      assert.equal(join.body.data.participant.leftAt, null);

      const leave = await authorizedRequest('post', `/api/meetings/${meetingId}/leave`, member.accessToken);
      assert.equal(leave.status, 200);
    }

    const memberRecords = await MeetingParticipant.find({ meetingId, userId: member.user.id }).sort({ joinedAt: 1 });
    assert.equal(memberRecords.length, 3);
    for (const r of memberRecords) {
      assert.ok(r.leftAt instanceof Date);
      assert.ok(r.leftAt >= r.joinedAt);
    }
  });

  await t.test('unauthenticated requests to meeting endpoints are rejected with 401 AUTH_REQUIRED', async () => {
    const validObjectId = new mongoose.Types.ObjectId().toString();

    const getRes = await request(app).get(`/api/meetings/${validObjectId}`);
    assert.equal(getRes.status, 401);
    assert.equal(getRes.body.error.code, 'AUTH_REQUIRED');

    const joinRes = await request(app).post(`/api/meetings/${validObjectId}/join`);
    assert.equal(joinRes.status, 401);
    assert.equal(joinRes.body.error.code, 'AUTH_REQUIRED');

    const leaveRes = await request(app).post(`/api/meetings/${validObjectId}/leave`);
    assert.equal(leaveRes.status, 401);
    assert.equal(leaveRes.body.error.code, 'AUTH_REQUIRED');
  });

  await t.test('malformed meeting IDs are rejected with 400 VALIDATION_ERROR', async () => {
    const { owner } = await createFixture();

    const invalidId = 'not-a-valid-mongo-id';
    const getRes = await authorizedRequest('get', `/api/meetings/${invalidId}`, owner.accessToken);
    assert.equal(getRes.status, 400);
    assert.equal(getRes.body.error.code, 'VALIDATION_ERROR');

    const joinRes = await authorizedRequest('post', `/api/meetings/${invalidId}/join`, owner.accessToken);
    assert.equal(joinRes.status, 400);
    assert.equal(joinRes.body.error.code, 'VALIDATION_ERROR');

    const leaveRes = await authorizedRequest('post', `/api/meetings/${invalidId}/leave`, owner.accessToken);
    assert.equal(leaveRes.status, 400);
    assert.equal(leaveRes.body.error.code, 'VALIDATION_ERROR');
  });
});
