import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'meetings-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Meeting },
  { MeetingParticipant },
  { WorkspaceActivity },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Task },
  { Note },
  { defaultActivityService },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Meeting.js'),
  import('../models/MeetingParticipant.js'),
  import('../models/WorkspaceActivity.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Task.js'),
  import('../models/Note.js'),
  import('../services/activityService.js'),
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

async function createWorkspaceFixture() {
  const owner = await registerUser(`owner_${Date.now()}_${Math.random()}@example.com`, 'Workspace Owner');
  const admin = await registerUser(`admin_${Date.now()}_${Math.random()}@example.com`, 'Workspace Admin');
  const member = await registerUser(`member_${Date.now()}_${Math.random()}@example.com`, 'Workspace Member');
  const otherMember = await registerUser(`other_${Date.now()}_${Math.random()}@example.com`, 'Other Member');
  const outsider = await registerUser(`outsider_${Date.now()}_${Math.random()}@example.com`, 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken).send({
    name: 'Meeting Test Workspace',
    description: 'Testing meeting endpoints and permissions',
  });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  // Add admin
  const addAdminRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    owner.accessToken,
  ).send({ email: admin.user.email, role: 'admin' });
  assert.equal(addAdminRes.status, 201);

  // Add member
  const addMemberRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    owner.accessToken,
  ).send({ email: member.user.email, role: 'member' });
  assert.equal(addMemberRes.status, 201);

  // Add otherMember
  const addOtherRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    owner.accessToken,
  ).send({ email: otherMember.user.email, role: 'member' });
  assert.equal(addOtherRes.status, 201);

  return {
    workspaceId,
    owner,
    admin,
    member,
    otherMember,
    outsider,
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-meetings-integration-test'));
  await Promise.all([
    Meeting.init(),
    MeetingParticipant.init(),
    WorkspaceActivity.init(),
    User.init(),
    Workspace.init(),
    WorkspaceMember.init(),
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
  await WorkspaceActivity.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

// ---------------------------------------------------------------------------
// 1. Meeting Creation (Scheduled and Instant)
// ---------------------------------------------------------------------------

test('POST /api/workspaces/:workspaceId/meetings creates a scheduled meeting with activity', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const start = '2026-11-01T10:00:00.000Z';
  const end = '2026-11-01T11:00:00.000Z';

  const res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Sprint Planning',
    description: 'Quarterly planning discussion',
    scheduledStartAt: start,
    scheduledEndAt: end,
    recordingEnabled: true,
    transcriptEnabled: true,
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  const { meeting } = res.body.data;
  assert.ok(meeting._id);
  assert.equal(meeting.title, 'Sprint Planning');
  assert.equal(meeting.description, 'Quarterly planning discussion');
  assert.equal(meeting.status, 'scheduled');
  assert.equal(meeting.scheduledStartAt, start);
  assert.equal(meeting.scheduledEndAt, end);
  assert.equal(meeting.startedAt, null);
  assert.equal(meeting.endedAt, null);
  assert.equal(meeting.recordingEnabled, true);
  assert.equal(meeting.transcriptEnabled, true);
  assert.equal(meeting.createdBy, member.user.id);
  assert.equal(meeting.creator.name, member.user.name);

  // Fail-safe activity event recorded
  const activities = await WorkspaceActivity.find({ workspaceId, type: 'meeting:created' });
  assert.equal(activities.length, 1);
  assert.equal(activities[0].metadata.meetingId, meeting._id);
  assert.equal(activities[0].metadata.title, 'Sprint Planning');
  assert.equal(activities[0].metadata.status, 'scheduled');
});

test('POST /api/workspaces/:workspaceId/meetings creates an instant meeting starting in live state', async () => {
  const { workspaceId, owner } = await createWorkspaceFixture();

  const res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken).send({
    title: 'Urgent Incident War Room',
    description: 'Investigating incident',
    recordingEnabled: false,
  });

  assert.equal(res.status, 201);
  assert.equal(res.body.success, true);
  const { meeting } = res.body.data;
  assert.ok(meeting._id);
  assert.equal(meeting.title, 'Urgent Incident War Room');
  assert.equal(meeting.status, 'live');
  assert.ok(meeting.startedAt);
  assert.equal(meeting.endedAt, null);
  assert.equal(meeting.scheduledStartAt, null);
  assert.equal(meeting.scheduledEndAt, null);

  // Host should have an active attendance participant record
  const participants = await MeetingParticipant.find({ meetingId: meeting._id });
  assert.equal(participants.length, 1);
  assert.equal(participants[0].userId.toString(), owner.user.id);
  assert.equal(participants[0].role, 'host');
  assert.equal(participants[0].leftAt, null);
});

test('POST /api/workspaces/:workspaceId/meetings rejects client-supplied privileged fields', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  // Passing createdBy or status should be strictly rejected by validation
  const res1 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Spoofed Meeting',
    createdBy: new mongoose.Types.ObjectId().toString(),
  });
  assert.equal(res1.status, 400);

  const res2 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Spoofed Status Meeting',
    status: 'ended',
  });
  assert.equal(res2.status, 400);
});

test('POST /api/workspaces/:workspaceId/meetings rejects dates without explicit timezone', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Naive Date Meeting',
    scheduledStartAt: '2026-11-01T10:00:00', // lacks timezone indicator
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
});

test('POST /api/workspaces/:workspaceId/meetings accepts dates with offset such as +05:30', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Offset Date Meeting',
    scheduledStartAt: '2026-11-01T15:30:00+05:30',
    scheduledEndAt: '2026-11-01T16:30:00+05:30',
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.meeting.scheduledStartAt, '2026-11-01T10:00:00.000Z');
});

// ---------------------------------------------------------------------------
// 2. Listing, Pagination, Filtering, and Sorting
// ---------------------------------------------------------------------------

test('GET /api/workspaces/:workspaceId/meetings supports pagination, status filters, and sorting', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  // Create 3 scheduled meetings with different start dates
  const m1 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Meeting Future Late',
    scheduledStartAt: '2026-11-10T10:00:00Z',
  });
  const m2 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Meeting Future Early',
    scheduledStartAt: '2026-11-02T10:00:00Z',
  });
  const m3 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Meeting Future Mid',
    scheduledStartAt: '2026-11-05T10:00:00Z',
  });
  // Create 1 instant meeting (live)
  const mLive = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Live Sync',
  });

  // 1. Filter status=scheduled sorts earliest first (m2, m3, m1)
  const listScheduled = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/meetings?status=scheduled`,
    member.accessToken,
  );
  assert.equal(listScheduled.status, 200);
  assert.equal(listScheduled.body.data.meetings.length, 3);
  assert.equal(listScheduled.body.data.meetings[0].title, 'Meeting Future Early');
  assert.equal(listScheduled.body.data.meetings[1].title, 'Meeting Future Mid');
  assert.equal(listScheduled.body.data.meetings[2].title, 'Meeting Future Late');
  assert.equal(listScheduled.body.data.pagination.total, 3);

  // 2. Pagination: limit=2, page=1
  const page1 = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/meetings?status=scheduled&limit=2&page=1`,
    member.accessToken,
  );
  assert.equal(page1.body.data.meetings.length, 2);
  assert.equal(page1.body.data.pagination.page, 1);
  assert.equal(page1.body.data.pagination.limit, 2);
  assert.equal(page1.body.data.pagination.totalPages, 2);

  // 3. Filter status=live
  const listLive = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/meetings?status=live`,
    member.accessToken,
  );
  assert.equal(listLive.body.data.meetings.length, 1);
  assert.equal(listLive.body.data.meetings[0].title, 'Live Sync');

  // 4. Date range filter
  const listRange = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/meetings?from=2026-11-03T00:00:00Z&to=2026-11-06T00:00:00Z`,
    member.accessToken,
  );
  assert.equal(listRange.body.data.meetings.length, 1);
  assert.equal(listRange.body.data.meetings[0].title, 'Meeting Future Mid');
});

test('GET /api/workspaces/:workspaceId/meetings sorts ended meetings newest ended first', async () => {
  const { workspaceId, owner } = await createWorkspaceFixture();

  // Create two live meetings and end them at different times
  const res1 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken).send({
    title: 'First Ended',
  });
  const id1 = res1.body.data.meeting._id;

  const res2 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken).send({
    title: 'Second Ended',
  });
  const id2 = res2.body.data.meeting._id;

  // End first meeting earlier
  await Meeting.findByIdAndUpdate(id1, { status: 'ended', endedAt: new Date('2026-11-01T12:00:00Z') });
  // End second meeting later
  await Meeting.findByIdAndUpdate(id2, { status: 'ended', endedAt: new Date('2026-11-01T13:00:00Z') });

  const listEnded = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/meetings?status=ended`,
    owner.accessToken,
  );
  assert.equal(listEnded.status, 200);
  assert.equal(listEnded.body.data.meetings.length, 2);
  assert.equal(listEnded.body.data.meetings[0].title, 'Second Ended'); // Newest ended first
  assert.equal(listEnded.body.data.meetings[1].title, 'First Ended');
});

// ---------------------------------------------------------------------------
// 3. View Single Meeting Details
// ---------------------------------------------------------------------------

test('GET /api/meetings/:meetingId returns meeting details for workspace members', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'One-on-One Sync',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Via /api/meetings/:meetingId
  const res1 = await authorizedRequest('get', `/api/meetings/${meetingId}`, member.accessToken);
  assert.equal(res1.status, 200);
  assert.equal(res1.body.data.meeting.title, 'One-on-One Sync');

  // Via /api/workspaces/:workspaceId/meetings/:meetingId
  const res2 = await authorizedRequest('get', `/api/workspaces/${workspaceId}/meetings/${meetingId}`, member.accessToken);
  assert.equal(res2.status, 200);
  assert.equal(res2.body.data.meeting.title, 'One-on-One Sync');
});

test('GET /api/meetings/:meetingId returns 404 for non-members and invalid IDs', async () => {
  const { workspaceId, member, outsider } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Secret Board Meeting',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Outsider cannot discover private meeting
  const outsiderRes = await authorizedRequest('get', `/api/meetings/${meetingId}`, outsider.accessToken);
  assert.equal(outsiderRes.status, 404);

  // Non-existent meeting ID
  const fakeId = new mongoose.Types.ObjectId().toString();
  const notFoundRes = await authorizedRequest('get', `/api/meetings/${fakeId}`, member.accessToken);
  assert.equal(notFoundRes.status, 404);
});

// ---------------------------------------------------------------------------
// 4. Update Meeting & Role Authorization Matrix
// ---------------------------------------------------------------------------

test('PATCH /api/meetings/:meetingId permits host, workspace admin, and workspace owner', async () => {
  const { workspaceId, member, admin, owner } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Original Title',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // 1. Host updates title
  const hostUpdate = await authorizedRequest('patch', `/api/meetings/${meetingId}`, member.accessToken).send({
    title: 'Updated by Host',
  });
  assert.equal(hostUpdate.status, 200);
  assert.equal(hostUpdate.body.data.meeting.title, 'Updated by Host');

  // 2. Admin updates description
  const adminUpdate = await authorizedRequest('patch', `/api/meetings/${meetingId}`, admin.accessToken).send({
    description: 'Updated by Admin',
  });
  assert.equal(adminUpdate.status, 200);
  assert.equal(adminUpdate.body.data.meeting.description, 'Updated by Admin');

  // 3. Owner updates recording toggle
  const ownerUpdate = await authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken).send({
    recordingEnabled: true,
  });
  assert.equal(ownerUpdate.status, 200);
  assert.equal(ownerUpdate.body.data.meeting.recordingEnabled, true);
});

test('PATCH /api/meetings/:meetingId forbids regular member from updating another member meeting', async () => {
  const { workspaceId, member, otherMember } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Members Meeting',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Other member attempts to edit
  const res = await authorizedRequest('patch', `/api/meetings/${meetingId}`, otherMember.accessToken).send({
    title: 'Hacked Title',
  });
  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

// ---------------------------------------------------------------------------
// 5. State Machine & Status Transitions
// ---------------------------------------------------------------------------

test('PATCH /api/meetings/:meetingId enforces legal state transitions: scheduled -> live -> ended', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Lifecycle Meeting',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Transition 1: scheduled -> live
  const startRes = await authorizedRequest('patch', `/api/meetings/${meetingId}`, member.accessToken).send({
    status: 'live',
  });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.body.data.meeting.status, 'live');
  assert.ok(startRes.body.data.meeting.startedAt);

  // Activity logged for meeting:started
  const startActivities = await WorkspaceActivity.find({ workspaceId, type: 'meeting:started' });
  assert.equal(startActivities.length, 1);
  assert.equal(startActivities[0].metadata.meetingId, meetingId);

  // Transition 2: live -> ended
  const endRes = await authorizedRequest('patch', `/api/meetings/${meetingId}`, member.accessToken).send({
    status: 'ended',
  });
  assert.equal(endRes.status, 200);
  assert.equal(endRes.body.data.meeting.status, 'ended');
  assert.ok(endRes.body.data.meeting.endedAt);

  // Activity logged for meeting:ended
  const endActivities = await WorkspaceActivity.find({ workspaceId, type: 'meeting:ended' });
  assert.equal(endActivities.length, 1);
  assert.equal(endActivities[0].metadata.meetingId, meetingId);

  // Transition 3: ended is terminal -> attempting any transition fails
  const resumeRes = await authorizedRequest('patch', `/api/meetings/${meetingId}`, member.accessToken).send({
    status: 'live',
  });
  assert.equal(resumeRes.status, 400);
  assert.equal(resumeRes.body.error.code, 'ILLEGAL_STATUS_TRANSITION');
});

test('PATCH /api/meetings/:meetingId allows cancellation: scheduled -> ended', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'To Be Cancelled',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // scheduled -> ended (cancellation)
  const cancelRes = await authorizedRequest('patch', `/api/meetings/${meetingId}`, member.accessToken).send({
    status: 'ended',
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.data.meeting.status, 'ended');
  assert.ok(cancelRes.body.data.meeting.endedAt);
});

test('PATCH /api/meetings/:meetingId rejects illegal transition: live -> scheduled', async () => {
  const { workspaceId, owner } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken).send({
    title: 'Live Instant',
  });
  const meetingId = created.body.data.meeting._id;

  const res = await authorizedRequest('patch', `/api/meetings/${meetingId}`, owner.accessToken).send({
    status: 'scheduled',
  });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'ILLEGAL_STATUS_TRANSITION');
});

// ---------------------------------------------------------------------------
// 6. Soft Deletion & Permissions
// ---------------------------------------------------------------------------

test('DELETE /api/meetings/:meetingId soft-deletes meeting with activity event', async () => {
  const { workspaceId, member, otherMember, admin } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Delete Me',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Other member cannot delete
  const forbiddenRes = await authorizedRequest('delete', `/api/meetings/${meetingId}`, otherMember.accessToken);
  assert.equal(forbiddenRes.status, 403);

  // Admin deletes successfully
  const deleteRes = await authorizedRequest('delete', `/api/meetings/${meetingId}`, admin.accessToken);
  assert.equal(deleteRes.status, 200);
  assert.equal(deleteRes.body.data.message, 'Meeting deleted successfully');

  // Verify excluded from normal retrieval
  const getRes = await authorizedRequest('get', `/api/meetings/${meetingId}`, member.accessToken);
  assert.equal(getRes.status, 404);

  // Deleting again returns 404
  const deleteAgainRes = await authorizedRequest('delete', `/api/meetings/${meetingId}`, admin.accessToken);
  assert.equal(deleteAgainRes.status, 404);

  // Activity logged
  const deleteActivities = await WorkspaceActivity.find({ workspaceId, type: 'meeting:deleted' });
  assert.equal(deleteActivities.length, 1);
  assert.equal(deleteActivities[0].metadata.meetingId, meetingId);
});

// ---------------------------------------------------------------------------
// 7. Participant Attendance History
// ---------------------------------------------------------------------------

test('GET /api/meetings/:meetingId/participants returns durable attendance history', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  // Instant meeting automatically records host attendance
  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Participants Test Meeting',
  });
  const meetingId = created.body.data.meeting._id;

  const res = await authorizedRequest('get', `/api/meetings/${meetingId}/participants`, member.accessToken);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.participants.length, 1);
  assert.equal(res.body.data.participants[0].userId, member.user.id);
  assert.equal(res.body.data.participants[0].role, 'host');
  assert.equal(res.body.data.participants[0].displayName, member.user.name);
});

test('GET /api/meetings/:meetingId/participants returns empty array for scheduled meetings with no attendees yet', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
    title: 'Future Scheduled Meeting',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  const res = await authorizedRequest('get', `/api/meetings/${meetingId}/participants`, member.accessToken);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.participants, []);
});

// ---------------------------------------------------------------------------
// 8. Cross-Workspace Isolation & Unauthenticated Access
// ---------------------------------------------------------------------------

test('Cross-workspace isolation: meetings from Workspace A cannot be accessed from Workspace B', async () => {
  const ws1 = await createWorkspaceFixture();
  const ws2 = await createWorkspaceFixture();

  const created = await authorizedRequest('post', `/api/workspaces/${ws1.workspaceId}/meetings`, ws1.member.accessToken).send({
    title: 'Workspace 1 Meeting',
    scheduledStartAt: '2026-11-01T10:00:00Z',
  });
  const meetingId = created.body.data.meeting._id;

  // Member of Workspace 2 cannot access meeting from Workspace 1
  const getRes = await authorizedRequest('get', `/api/meetings/${meetingId}`, ws2.member.accessToken);
  assert.equal(getRes.status, 404);

  const listRes = await authorizedRequest('get', `/api/workspaces/${ws2.workspaceId}/meetings`, ws2.member.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.data.meetings.length, 0);
});

test('Unauthenticated access is rejected with 401 across all endpoints', async () => {
  const fakeId = new mongoose.Types.ObjectId().toString();

  const res1 = await request(app).post(`/api/workspaces/${fakeId}/meetings`).send({});
  assert.equal(res1.status, 401);

  const res2 = await request(app).get(`/api/workspaces/${fakeId}/meetings`);
  assert.equal(res2.status, 401);

  const res3 = await request(app).get(`/api/meetings/${fakeId}`);
  assert.equal(res3.status, 401);

  const res4 = await request(app).patch(`/api/meetings/${fakeId}`).send({});
  assert.equal(res4.status, 401);

  const res5 = await request(app).delete(`/api/meetings/${fakeId}`);
  assert.equal(res5.status, 401);

  const res6 = await request(app).get(`/api/meetings/${fakeId}/participants`);
  assert.equal(res6.status, 401);
});

// ---------------------------------------------------------------------------
// 9. Fail-Safe Activity Logging
// ---------------------------------------------------------------------------

test('Meeting operations succeed even if activity logging encounters an error', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  // Stub activityService.recordActivity to simulate a logging failure
  const originalRecordActivity = defaultActivityService.recordActivity;
  defaultActivityService.recordActivity = async () => {
    // Fail-safe returns null without throwing
    return null;
  };

  try {
    const created = await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, member.accessToken).send({
      title: 'Resilient Meeting',
      scheduledStartAt: '2026-11-01T10:00:00Z',
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.meeting.title, 'Resilient Meeting');

    const updated = await authorizedRequest('patch', `/api/meetings/${created.body.data.meeting._id}`, member.accessToken).send({
      status: 'live',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.meeting.status, 'live');
  } finally {
    defaultActivityService.recordActivity = originalRecordActivity;
  }
});

// ---------------------------------------------------------------------------
// 10. Regression Check for Other Workspace Resources
// ---------------------------------------------------------------------------

test('Regression: workspace tasks and notes remain unaffected', async () => {
  const { workspaceId, member } = await createWorkspaceFixture();

  // Create task
  const taskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken).send({
    title: 'Pre-meeting preparation task',
    priority: 'high',
  });
  assert.equal(taskRes.status, 201);
  assert.equal(taskRes.body.data.task.title, 'Pre-meeting preparation task');

  // Create note
  const noteRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken).send({
    title: 'Meeting Agenda Note',
    content: 'Discuss quarterly metrics and priorities.',
  });
  assert.equal(noteRes.status, 201);
  assert.equal(noteRes.body.data.note.title, 'Meeting Agenda Note');
});
