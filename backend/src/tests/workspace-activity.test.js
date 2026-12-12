import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'activity-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { WorkspaceActivity },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Note },
  { Task },
  { Message },
  { FileRecord },
  { Whiteboard },
  { createActivityService, sanitizeActivityMetadata },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/WorkspaceActivity.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Note.js'),
  import('../models/Task.js'),
  import('../models/Message.js'),
  import('../models/FileRecord.js'),
  import('../models/Whiteboard.js'),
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

async function createWorkspaceWithMembers() {
  const owner = await registerUser('owner@example.com', 'Workspace Owner');
  const member = await registerUser('member@example.com', 'Workspace Member');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Activity Test Space', description: 'Testing workspace activity log' });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  const addMemberRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    owner.accessToken,
  ).send({ email: 'member@example.com', role: 'member' });
  assert.equal(addMemberRes.status, 201);
  const memberRecordId = addMemberRes.body.data.member._id;

  return {
    workspaceId,
    memberRecordId,
    owner,
    member,
    outsider,
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-activity-test'));
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await WorkspaceActivity.deleteMany({});
  await Note.deleteMany({});
  await Task.deleteMany({});
  await Message.deleteMany({});
  await FileRecord.deleteMany({});
  await Whiteboard.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

test('WorkspaceActivity model validation and index definition', async () => {
  const indexes = WorkspaceActivity.schema.indexes();
  const hasCompoundIndex = indexes.some(([fields]) => (
    fields.workspaceId === 1 && fields.deletedAt === 1 && fields.createdAt === -1
  ));
  assert.ok(hasCompoundIndex, 'Schema must define compound index on { workspaceId, deletedAt, createdAt }');

  // Rejects saving without workspaceId
  await assert.rejects(
    async () => {
      await WorkspaceActivity.create({ type: 'test:event' });
    },
    /Path `workspaceId` is required/,
  );

  // Rejects saving without type
  const owner = await registerUser('valid-user@example.com', 'Valid User');
  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Validation Space' });
  const wsId = wsRes.body.data.workspace._id;

  await assert.rejects(
    async () => {
      await WorkspaceActivity.create({ workspaceId: wsId });
    },
    /Path `type` is required/,
  );
});

test('workspace and member mutations record activities', async () => {
  const { workspaceId, memberRecordId, owner, member } = await createWorkspaceWithMembers();

  // 1. Workspace update
  const updateRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}`, owner.accessToken)
    .send({ name: 'Renamed Space' });
  assert.equal(updateRes.status, 200);

  // 2. Member role update
  const roleRes = await authorizedRequest(
    'patch',
    `/api/workspaces/${workspaceId}/members/${memberRecordId}`,
    owner.accessToken,
  ).send({ role: 'admin' });
  assert.equal(roleRes.status, 200);

  // 3. Member removal
  const removeRes = await authorizedRequest(
    'delete',
    `/api/workspaces/${workspaceId}/members/${memberRecordId}`,
    owner.accessToken,
  );
  assert.equal(removeRes.status, 200);

  // Fetch activities
  const activityRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity`, owner.accessToken);
  assert.equal(activityRes.status, 200);
  assert.equal(activityRes.body.success, true);

  const activities = activityRes.body.data.activities;
  const types = activities.map((a) => a.type);

  assert.ok(types.includes('workspace:created'));
  assert.ok(types.includes('member:added'));
  assert.ok(types.includes('workspace:updated'));
  assert.ok(types.includes('member:updated'));
  assert.ok(types.includes('member:removed'));

  // Verify actor population (name is present, email is omitted for privacy)
  const createdAct = activities.find((a) => a.type === 'workspace:created');
  assert.equal(createdAct.actor.name, 'Workspace Owner');
  assert.equal(createdAct.actor.email, undefined);
  assert.equal(createdAct.metadata.name, 'Activity Test Space');
});

test('collaboration actions (messages, notes, tasks, files, whiteboard) record activities with safe metadata', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  // 1. Chat message
  const msgRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, owner.accessToken)
    .send({ content: 'Confidential secret message text' });
  assert.equal(msgRes.status, 201);

  // 2. Note create, update, delete
  const noteRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, owner.accessToken)
    .send({ title: 'Sprint Architecture', content: 'Secret markdown content body' });
  assert.equal(noteRes.status, 201);
  const noteId = noteRes.body.data.note._id;

  const noteUpdateRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, owner.accessToken)
    .send({ title: 'Sprint Architecture v2' });
  assert.equal(noteUpdateRes.status, 200);

  const noteDeleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/notes/${noteId}`, owner.accessToken);
  assert.equal(noteDeleteRes.status, 200);

  // 3. Task create, update, delete
  const taskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, owner.accessToken)
    .send({ title: 'Deploy to Staging', priority: 'high', status: 'todo' });
  assert.equal(taskRes.status, 201);
  const taskId = taskRes.body.data.task._id;

  const taskUpdateRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, owner.accessToken)
    .send({ status: 'done' });
  assert.equal(taskUpdateRes.status, 200);

  const taskDeleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${taskId}`, owner.accessToken);
  assert.equal(taskDeleteRes.status, 200);

  // 4. File upload and delete
  const fileRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, owner.accessToken)
    .attach('file', Buffer.from('Sample file text content'), 'document.txt');
  assert.equal(fileRes.status, 201);
  const fileId = fileRes.body.data.file._id;

  const fileDeleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/files/${fileId}`, owner.accessToken);
  assert.equal(fileDeleteRes.status, 200);

  // 5. Whiteboard clear
  const wbGetRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/whiteboard`, owner.accessToken);
  assert.equal(wbGetRes.status, 200);
  const wbId = wbGetRes.body.data.whiteboard._id;

  const wbClearRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/whiteboards/${wbId}/clear`, owner.accessToken);
  assert.equal(wbClearRes.status, 200);

  // Check activity log
  const activityRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?limit=50`, owner.accessToken);
  assert.equal(activityRes.status, 200);
  const activities = activityRes.body.data.activities;
  const types = activities.map((a) => a.type);

  assert.ok(types.includes('message:sent'));
  assert.ok(types.includes('note:created'));
  assert.ok(types.includes('note:updated'));
  assert.ok(types.includes('note:deleted'));
  assert.ok(types.includes('task:created'));
  assert.ok(types.includes('task:updated'));
  assert.ok(types.includes('task:deleted'));
  assert.ok(types.includes('file:uploaded'));
  assert.ok(types.includes('file:deleted'));
  assert.ok(types.includes('whiteboard:cleared'));

  // Ensure safe metadata: NO secret message content, NO note content, NO binary buffer
  const msgAct = activities.find((a) => a.type === 'message:sent');
  assert.equal(msgAct.metadata.content, undefined);
  assert.ok(msgAct.metadata.messageId);

  const noteAct = activities.find((a) => a.type === 'note:created');
  assert.equal(noteAct.metadata.content, undefined);
  assert.equal(noteAct.metadata.title, 'Sprint Architecture');

  const fileAct = activities.find((a) => a.type === 'file:uploaded');
  assert.equal(fileAct.metadata.buffer, undefined);
  assert.equal(fileAct.metadata.filename, 'document.txt');

  const wbAct = activities.find((a) => a.type === 'whiteboard:cleared');
  assert.equal(wbAct.metadata.state, undefined);
  assert.equal(wbAct.metadata.whiteboardId, wbId);
});

test('retrieves activity in newest-first order with pagination and type filtering', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  // Create 5 notes with distinct titles
  for (let i = 1; i <= 5; i += 1) {
    await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, owner.accessToken)
      .send({ title: `Note ${i}`, content: `Body ${i}` });
  }

  // Page 1 with limit 2
  const page1Res = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?page=1&limit=2`, owner.accessToken);
  assert.equal(page1Res.status, 200);
  assert.equal(page1Res.body.data.activities.length, 2);
  assert.equal(page1Res.body.data.pagination.page, 1);
  assert.equal(page1Res.body.data.pagination.limit, 2);
  assert.ok(page1Res.body.data.pagination.total >= 5);

  // Newest first check: Note 5 then Note 4
  assert.equal(page1Res.body.data.activities[0].metadata.title, 'Note 5');
  assert.equal(page1Res.body.data.activities[1].metadata.title, 'Note 4');

  // Page 2 with limit 2
  const page2Res = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?page=2&limit=2`, owner.accessToken);
  assert.equal(page2Res.status, 200);
  assert.equal(page2Res.body.data.activities.length, 2);
  assert.equal(page2Res.body.data.activities[0].metadata.title, 'Note 3');
  assert.equal(page2Res.body.data.activities[1].metadata.title, 'Note 2');

  // Filter by type: type=workspace:created
  const filterRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?type=workspace:created`, owner.accessToken);
  assert.equal(filterRes.status, 200);
  assert.equal(filterRes.body.data.activities.length, 1);
  assert.equal(filterRes.body.data.activities[0].type, 'workspace:created');

  // Both /activity and /activities work
  const pluralRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activities`, owner.accessToken);
  assert.equal(pluralRes.status, 200);
  assert.ok(pluralRes.body.data.activities.length > 0);
});

test('rejects invalid pagination parameters with 400 validation error', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  const zeroPageRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?page=0`, owner.accessToken);
  assert.equal(zeroPageRes.status, 400);

  const negLimitRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?limit=-5`, owner.accessToken);
  assert.equal(negLimitRes.status, 400);

  const oversizedLimitRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity?limit=200`, owner.accessToken);
  assert.equal(oversizedLimitRes.status, 400);

  const invalidWsIdRes = await authorizedRequest('get', '/api/workspaces/not-an-objectid/activity', owner.accessToken);
  assert.equal(invalidWsIdRes.status, 400);
});

test('unauthenticated requests return 401', async () => {
  const { workspaceId } = await createWorkspaceWithMembers();

  const res = await request(app).get(`/api/workspaces/${workspaceId}/activity`);
  assert.equal(res.status, 401);
});

test('workspace non-member access returns 404 tenant isolation', async () => {
  const { workspaceId, outsider } = await createWorkspaceWithMembers();

  const res = await authorizedRequest('get', `/api/workspaces/${workspaceId}/activity`, outsider.accessToken);
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'NOT_FOUND');
});

test('cross-workspace isolation: Workspace 1 activities do not leak to Workspace 2', async () => {
  const user1 = await registerUser('ws1-user@example.com', 'WS1 User');
  const user2 = await registerUser('ws2-user@example.com', 'WS2 User');

  const ws1Res = await authorizedRequest('post', '/api/workspaces', user1.accessToken).send({ name: 'Space 1' });
  const ws2Res = await authorizedRequest('post', '/api/workspaces', user2.accessToken).send({ name: 'Space 2' });

  const ws1 = ws1Res.body.data.workspace._id;
  const ws2 = ws2Res.body.data.workspace._id;

  // Add notes in Workspace 1
  await authorizedRequest('post', `/api/workspaces/${ws1}/notes`, user1.accessToken)
    .send({ title: 'WS1 Secret Note' });

  // Query Workspace 2 activities
  const ws2ActRes = await authorizedRequest('get', `/api/workspaces/${ws2}/activity`, user2.accessToken);
  assert.equal(ws2ActRes.status, 200);

  const ws2Titles = ws2ActRes.body.data.activities.map((a) => a.metadata?.title).filter(Boolean);
  assert.ok(!ws2Titles.includes('WS1 Secret Note'));
  assert.equal(ws2ActRes.body.data.activities.every((a) => a.workspaceId === ws2), true);
});

test('sanitizeActivityMetadata removes sensitive and oversized properties', () => {
  const input = {
    noteId: '123',
    title: 'Safe Title',
    password: 'super-secret-password',
    token: 'jwt.token.here',
    accessToken: 'access.token',
    refreshToken: 'refresh.token',
    content: 'Very long confidential note markdown...',
    state: { elements: [1, 2, 3] },
    buffer: Buffer.from('data'),
    secret: 'hidden',
  };

  const output = sanitizeActivityMetadata(input);
  assert.equal(output.noteId, '123');
  assert.equal(output.title, 'Safe Title');
  assert.equal(output.password, undefined);
  assert.equal(output.token, undefined);
  assert.equal(output.accessToken, undefined);
  assert.equal(output.refreshToken, undefined);
  assert.equal(output.content, undefined);
  assert.equal(output.state, undefined);
  assert.equal(output.buffer, undefined);
  assert.equal(output.secret, undefined);

  // Prototype pollution attempt
  const dangerousInput = JSON.parse('{"__proto__": {"polluted": true}, "safe": "value"}');
  const safeOutput = sanitizeActivityMetadata(dangerousInput);
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(safeOutput.safe, 'value');

  // Oversized string truncation
  const longStr = 'a'.repeat(600);
  const truncatedOutput = sanitizeActivityMetadata({ description: longStr });
  assert.equal(truncatedOutput.description.length, 500);

  // Deep nesting bounded to depth 2
  const deepInput = { l1: { l2: { l3: { l4: 'too deep' } } } };
  const boundedOutput = sanitizeActivityMetadata(deepInput);
  assert.deepEqual(boundedOutput.l1.l2.l3, {});
});

test('activity recording failure does not cause primary action to fail', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  // Create an activity service with a logger that captures errors
  const loggedErrors = [];
  const mockLogger = {
    error: (data, msg) => {
      loggedErrors.push({ data, msg });
    },
    warn: () => {},
    info: () => {},
  };

  const failingService = createActivityService(mockLogger);

  // Monkey-patch WorkspaceActivity.create to simulate database error
  const originalCreate = WorkspaceActivity.create;
  WorkspaceActivity.create = async () => {
    throw new Error('Simulated database failure during activity recording');
  };

  try {
    // Record activity should return null and log the error, not throw
    const result = await failingService.recordActivity({
      workspaceId,
      actorId: owner.user.id,
      type: 'test:failure',
      metadata: { test: true },
    });

    assert.equal(result, null);
    assert.equal(loggedErrors.length, 1);
    assert.equal(loggedErrors[0].msg, 'Failed to record workspace activity');
    assert.match(loggedErrors[0].data.err.message, /Simulated database failure/);
  } finally {
    WorkspaceActivity.create = originalCreate;
  }
});
