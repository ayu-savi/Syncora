import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server as SocketIOServer } from 'socket.io';
import { io as createSocketClient } from 'socket.io-client';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'workspace-automation-test-secret-only-123';

const testStorageDir = path.join(
  os.tmpdir(),
  `syncora-automation-storage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
);

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Meeting },
  { TranscriptSegment },
  { MeetingIntelligence },
  { Task },
  { Note },
  { FileRecord },
  { Message },
  { Notification },
  { WorkspaceActivity },
  { createAccessToken },
  { LocalStorageProvider },
  { setStorageProvider, resetStorageProvider },
  { createSocketAuthenticationMiddleware },
  { registerSocketHandlers, setSocketServer },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Meeting.js'),
  import('../models/TranscriptSegment.js'),
  import('../models/MeetingIntelligence.js'),
  import('../models/Task.js'),
  import('../models/Note.js'),
  import('../models/FileRecord.js'),
  import('../models/Message.js'),
  import('../models/Notification.js'),
  import('../models/WorkspaceActivity.js'),
  import('../utils/jwt.js'),
  import('../lib/storage/localStorage.js'),
  import('../lib/storage/storageService.js'),
  import('../socket/middleware/authenticateSocket.js'),
  import('../socket/socketService.js'),
]);

setStorageProvider(new LocalStorageProvider({ baseDir: testStorageDir }));

const testPassword = 'correct horse battery staple';
let mongoServer;
let httpServer;
let ioServer;
let baseUrl;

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

function authorizedRequest(method, urlPath, accessToken) {
  return request(app)[method](urlPath).set('Authorization', `Bearer ${accessToken}`);
}

async function setupWorkspace() {
  const owner = await registerUser('owner@example.com', 'Owner User');
  const member = await registerUser('member@example.com', 'Alex Rivera');
  const invitee = await registerUser('invitee@example.com', 'Priya Nair');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken).send({
    name: 'Automation Lab',
    description: 'Workspace for Phase 4 verification',
  });
  assert.equal(wsRes.status, 201);
  const workspace = wsRes.body.data.workspace;

  await WorkspaceMember.create({
    workspaceId: workspace._id,
    userId: member.user.id,
    role: 'member',
    status: 'active',
    invitedBy: owner.user.id,
    joinedAt: new Date(),
  });

  return { owner, member, invitee, outsider, workspace };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());

  httpServer = http.createServer(app);
  ioServer = new SocketIOServer(httpServer, { cors: { origin: '*' } });
  ioServer.use(createSocketAuthenticationMiddleware());
  setSocketServer(ioServer);
  registerSocketHandlers(ioServer);

  await new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => {
      const addr = httpServer.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    Meeting.deleteMany({}),
    TranscriptSegment.deleteMany({}),
    MeetingIntelligence.deleteMany({}),
    Task.deleteMany({}),
    Note.deleteMany({}),
    FileRecord.deleteMany({}),
    Message.deleteMany({}),
    Notification.deleteMany({}),
    WorkspaceActivity.deleteMany({}),
  ]);
  if (fs.existsSync(testStorageDir)) {
    fs.rmSync(testStorageDir, { recursive: true, force: true });
  }
  fs.mkdirSync(testStorageDir, { recursive: true });
});

after(async () => {
  setSocketServer(null);
  if (ioServer) await new Promise((resolve) => ioServer.close(resolve));
  if (httpServer) await new Promise((resolve) => httpServer.close(resolve));
  resetStorageProvider();
  if (fs.existsSync(testStorageDir)) {
    fs.rmSync(testStorageDir, { recursive: true, force: true });
  }
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

test('approves AI action items into tasks with duplicate prevention, member matching, and dismiss controls', async () => {
  const { owner, member, outsider, workspace } = await setupWorkspace();

  const meetingRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspace._id}/meetings`,
    owner.accessToken,
  ).send({
    title: 'Sprint Planning',
    transcriptEnabled: true,
  });
  const meeting = meetingRes.body.data.meeting;

  await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/transcript/segments`,
    owner.accessToken,
  ).send({
    segments: [
      {
        speakerName: 'Owner User',
        text: 'Action: deploy telemetry dashboards for @Alex Rivera by 2026-12-25 high priority.',
        timestampMs: 0,
      },
      {
        speakerName: 'Owner User',
        text: 'Action item: review optional staging alerts next sprint.',
        timestampMs: 5000,
      },
    ],
  });

  const genRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/intelligence/generate`,
    owner.accessToken,
  ).send({});
  assert.equal(genRes.status, 200);
  const { actionItems } = genRes.body.data.intelligence;
  assert.equal(actionItems.length, 2);
  assert.equal(actionItems[0].suggestedAssigneeId, member.user.id);

  // Approve first item with user edits + member assignee
  const approveRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/action-items/approve`,
    owner.accessToken,
  ).send({
    items: [
      {
        itemId: actionItems[0].itemId,
        title: 'Deploy telemetry dashboards (Reviewed)',
        description: 'Approved with explicit assignee',
        priority: 'urgent',
        assigneeId: member.user.id,
        dueDate: '2026-12-25',
      },
    ],
  });
  assert.equal(approveRes.status, 201);
  assert.equal(approveRes.body.data.tasks.length, 1);
  const createdTask = approveRes.body.data.tasks[0];
  assert.equal(createdTask.title, 'Deploy telemetry dashboards (Reviewed)');
  assert.equal(createdTask.source, 'ai-generated');
  assert.equal(createdTask.sourceMeetingId, meeting._id);
  assert.equal(createdTask.assigneeId, member.user.id);

  const updatedFirstItem = approveRes.body.data.intelligence.actionItems[0];
  assert.equal(updatedFirstItem.status, 'approved');
  assert.equal(updatedFirstItem.linkedTaskId, createdTask._id);

  // Re-submitting an already-approved item prevents duplicate task creation
  const duplicateRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/action-items/approve`,
    owner.accessToken,
  ).send({
    items: [
      {
        itemId: actionItems[0].itemId,
        title: 'Duplicate attempt',
      },
    ],
  });
  assert.equal(duplicateRes.status, 409);
  assert.equal(duplicateRes.body.error.code, 'ACTION_ITEM_ALREADY_APPROVED');

  // Cannot assign to a non-member
  const badAssigneeRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/action-items/approve`,
    owner.accessToken,
  ).send({
    items: [
      {
        itemId: actionItems[1].itemId,
        title: 'Bad assignee check',
        assigneeId: outsider.user.id,
      },
    ],
  });
  assert.equal(badAssigneeRes.status, 400);
  assert.equal(badAssigneeRes.body.error.code, 'INVALID_ASSIGNEE');

  // Dismiss second pending item cleanly
  const dismissRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/action-items/${actionItems[1].itemId}/dismiss`,
    member.accessToken,
  );
  assert.equal(dismissRes.status, 200);
  assert.equal(dismissRes.body.data.intelligence.actionItems[1].status, 'dismissed');

  // Dismissing an already-approved item fails cleanly
  const dismissApprovedRes = await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/action-items/${actionItems[0].itemId}/dismiss`,
    owner.accessToken,
  );
  assert.equal(dismissApprovedRes.status, 409);

  // Outsider gets 404
  assert.equal(
    (
      await authorizedRequest(
        'post',
        `/api/meetings/${meeting._id}/action-items/approve`,
        outsider.accessToken,
      ).send({ items: [{ itemId: actionItems[1].itemId, title: 'x' }] })
    ).status,
    404,
  );
});

test('aggregates workspace project memory and AI insights and isolates outsiders', async () => {
  const { owner, outsider, workspace } = await setupWorkspace();

  await Task.create([
    {
      workspaceId: workspace._id,
      title: 'Fix OAuth redirect blocker',
      status: 'blocked',
      priority: 'high',
      createdBy: owner.user.id,
      updatedBy: owner.user.id,
    },
    {
      workspaceId: workspace._id,
      title: 'Ship API audit logs',
      status: 'in_progress',
      priority: 'high',
      dueDate: new Date('2020-01-01T00:00:00.000Z'),
      createdBy: owner.user.id,
      updatedBy: owner.user.id,
    },
    {
      workspaceId: workspace._id,
      title: 'Bootstrap repository',
      status: 'done',
      priority: 'medium',
      createdBy: owner.user.id,
      updatedBy: owner.user.id,
    },
  ]);

  const meetingRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspace._id}/meetings`,
    owner.accessToken,
  ).send({ title: 'Release Checkpoint', transcriptEnabled: true });
  const meeting = meetingRes.body.data.meeting;

  await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/transcript/segments`,
    owner.accessToken,
  ).send({ text: 'Agreed to prioritize unblocking OAuth redirect before release.' });

  await authorizedRequest(
    'post',
    `/api/meetings/${meeting._id}/intelligence/generate`,
    owner.accessToken,
  ).send({});

  const insightsRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspace._id}/insights`,
    owner.accessToken,
  );
  assert.equal(insightsRes.status, 200);
  const { metrics, insights } = insightsRes.body.data;
  assert.equal(metrics.taskStats.total, 3);
  assert.equal(metrics.taskStats.blocked, 1);
  assert.equal(metrics.taskStats.overdue, 1);
  assert.equal(metrics.taskStats.done, 1);
  assert.ok(insights.overview.includes('Automation Lab'));
  assert.ok(insights.risks.length >= 2);
  assert.ok(insights.recommendedNextSteps.length >= 1);

  const outsiderInsights = await authorizedRequest(
    'get',
    `/api/workspaces/${workspace._id}/insights`,
    outsider.accessToken,
  );
  assert.equal(outsiderInsights.status, 404);
});

test('updates user profile fields and serves them consistently', async () => {
  const { owner } = await setupWorkspace();

  const patchRes = await authorizedRequest('patch', '/api/users/me/profile', owner.accessToken).send({
    name: 'Owner Updated',
    title: 'Staff Systems Architect',
    bio: 'Leading workspace real-time systems.',
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.data.user.name, 'Owner Updated');
  assert.equal(patchRes.body.data.user.title, 'Staff Systems Architect');
  assert.equal(patchRes.body.data.user.bio, 'Leading workspace real-time systems.');

  const getRes = await authorizedRequest('get', '/api/users/me', owner.accessToken);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.data.user.title, 'Staff Systems Architect');
  assert.equal(getRes.body.data.user.bio, 'Leading workspace real-time systems.');

  const badRes = await authorizedRequest('patch', '/api/users/me/profile', owner.accessToken).send({
    name: '   ',
  });
  assert.equal(badRes.status, 400);
});

test('manages pending workspace invitations, emits real-time Socket.IO notifications, and handles read states', async () => {
  const { owner, member, invitee, outsider, workspace } = await setupWorkspace();

  // Connect invitee over Socket.IO to verify live notification:new delivery
  const inviteeToken = createAccessToken(invitee.user.id);
  const clientSocket = createSocketClient(baseUrl, {
    auth: { accessToken: inviteeToken },
    transports: ['websocket'],
  });
  const receivedNotifications = [];
  clientSocket.on('notification:new', (payload) => {
    receivedNotifications.push(payload.notification);
  });

  await new Promise((resolve) => {
    clientSocket.on('connect', resolve);
  });

  try {
    // Non-admin regular member cannot invite
    const forbiddenInvite = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations`,
      member.accessToken,
    ).send({ email: invitee.user.email, role: 'member' });
    assert.equal(forbiddenInvite.status, 403);

    // Owner invites registered invitee -> status 'invited'
    const inviteRes = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations`,
      owner.accessToken,
    ).send({ email: invitee.user.email, role: 'admin' });
    assert.equal(inviteRes.status, 201);
    assert.equal(inviteRes.body.data.invitation.status, 'invited');

    // Duplicate pending invitation blocked
    const dupInviteRes = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations`,
      owner.accessToken,
    ).send({ email: invitee.user.email, role: 'member' });
    assert.equal(dupInviteRes.status, 409);

    // Real-time notification arrived on user room
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.ok(receivedNotifications.some((n) => n.type === 'workspace:invitation'));

    // Invitee sees pending invitation before accepting (and cannot access workspace yet)
    assert.equal(
      (await authorizedRequest('get', `/api/workspaces/${workspace._id}`, invitee.accessToken)).status,
      404,
    );
    const listInvites = await authorizedRequest('get', '/api/workspaces/invitations', invitee.accessToken);
    assert.equal(listInvites.status, 200);
    assert.equal(listInvites.body.data.invitations.length, 1);
    assert.equal(listInvites.body.data.invitations[0].workspaceId, workspace._id);

    // Invitee accepts invitation -> becomes active admin
    const acceptRes = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations/respond`,
      invitee.accessToken,
    ).send({ action: 'accept' });
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.data.status, 'active');

    const accessWs = await authorizedRequest('get', `/api/workspaces/${workspace._id}`, invitee.accessToken);
    assert.equal(accessWs.status, 200);
    assert.equal(accessWs.body.data.workspace.role, 'admin');

    // Task assignment triggers notification to assignee
    const assignRes = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/tasks`,
      owner.accessToken,
    ).send({
      title: 'Review invitee onboarding',
      assigneeId: invitee.user.id,
    });
    assert.equal(assignRes.status, 201);

    const notifsRes = await authorizedRequest('get', '/api/notifications', invitee.accessToken);
    assert.equal(notifsRes.status, 200);
    assert.ok(notifsRes.body.data.unreadCount >= 2);
    const firstNotifId = notifsRes.body.data.notifications[0]._id;

    // Mark single notification read
    const readOne = await authorizedRequest(
      'patch',
      `/api/notifications/${firstNotifId}/read`,
      invitee.accessToken,
    );
    assert.equal(readOne.status, 200);
    assert.ok(readOne.body.data.notification.readAt);

    // Mark remaining notifications read
    const readAll = await authorizedRequest('patch', '/api/notifications/read-all', invitee.accessToken);
    assert.equal(readAll.status, 200);
    const afterReadAll = await authorizedRequest('get', '/api/notifications', invitee.accessToken);
    assert.equal(afterReadAll.body.data.unreadCount, 0);

    // Decline flow keeps user out of workspace
    await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations`,
      owner.accessToken,
    ).send({ email: outsider.user.email, role: 'member' });

    const declineRes = await authorizedRequest(
      'post',
      `/api/workspaces/${workspace._id}/invitations/respond`,
      outsider.accessToken,
    ).send({ action: 'decline' });
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.body.data.status, 'declined');
    assert.equal(
      (await authorizedRequest('get', `/api/workspaces/${workspace._id}`, outsider.accessToken)).status,
      404,
    );
  } finally {
    clientSocket.disconnect();
  }
});

test('searches across tasks, notes, files, chat messages, and meetings for workspace members only', async () => {
  const { owner, member, outsider, workspace } = await setupWorkspace();

  await authorizedRequest('post', `/api/workspaces/${workspace._id}/tasks`, owner.accessToken).send({
    title: 'Aurora deployment rollout',
  });
  await authorizedRequest('post', `/api/workspaces/${workspace._id}/notes`, member.accessToken).send({
    title: 'Architecture Spec',
    content: 'Aurora cluster checklist notes.',
  });
  await authorizedRequest('post', `/api/workspaces/${workspace._id}/files`, member.accessToken).attach(
    'file',
    Buffer.from('aurora runbook'),
    'aurora-runbook.txt',
  );
  await authorizedRequest('post', `/api/workspaces/${workspace._id}/messages`, member.accessToken).send({
    content: 'Please verify Aurora staging latency.',
  });
  await authorizedRequest('post', `/api/workspaces/${workspace._id}/meetings`, owner.accessToken).send({
    title: 'Aurora Launch Sync',
  });

  const searchRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspace._id}/search?q=Aurora`,
    member.accessToken,
  );
  assert.equal(searchRes.status, 200);
  const { totalCount, results } = searchRes.body.data;
  assert.equal(totalCount, 5);
  assert.equal(results.tasks.length, 1);
  assert.equal(results.notes.length, 1);
  assert.equal(results.files.length, 1);
  assert.equal(results.messages.length, 1);
  assert.equal(results.meetings.length, 1);

  const outsiderSearch = await authorizedRequest(
    'get',
    `/api/workspaces/${workspace._id}/search?q=Aurora`,
    outsider.accessToken,
  );
  assert.equal(outsiderSearch.status, 404);
});
