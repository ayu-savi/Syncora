import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'whiteboard-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Whiteboard },
  { User },
  { Workspace },
  { WorkspaceMember },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Whiteboard.js'),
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

async function createWorkspaceWithMembers() {
  const owner = await registerUser('board-owner@example.com', 'Board Owner');
  const member = await registerUser('board-member@example.com', 'Board Member');
  const nonMember = await registerUser('board-outsider@example.com', 'Board Outsider');

  const wsResponse = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Design Space', description: 'Whiteboard workspace' });
  assert.equal(wsResponse.status, 201);
  const workspaceId = wsResponse.body.data.workspace._id;

  const addMemberResponse = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    owner.accessToken,
  ).send({ email: member.user.email, role: 'member' });
  assert.equal(addMemberResponse.status, 201);

  return { owner, member, nonMember, workspaceId };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { dbName: 'syncora-test-whiteboard' } });
  await connectDatabase(mongoServer.getUri());
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Promise.all([
    Whiteboard.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    User.deleteMany({}),
  ]);
});

test('Whiteboard API: authorized member gets or auto-creates default whiteboard', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  // Initial retrieval auto-creates default board
  const response = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboards`,
    member.accessToken,
  );
  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.ok(Array.isArray(response.body.data.whiteboards));
  assert.equal(response.body.data.whiteboards.length, 1);

  const board = response.body.data.whiteboards[0];
  assert.equal(board.workspaceId, workspaceId);
  assert.equal(board.title, 'Workspace Whiteboard');
  assert.deepEqual(board.state.elements, []);
  assert.equal(board.version, 1);

  // Alias endpoint /whiteboard also returns default board
  const aliasResponse = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboard`,
    member.accessToken,
  );
  assert.equal(aliasResponse.status, 200);
  assert.equal(aliasResponse.body.data.whiteboard._id, board._id);
});

test('Whiteboard API: saves board state and increments version with updater metadata', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  const getRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboards`,
    member.accessToken,
  );
  const boardId = getRes.body.data.whiteboards[0]._id;

  const elements = [
    {
      id: 'rect-1',
      type: 'rectangle',
      color: '#2563eb',
      strokeWidth: 4,
      x: 100,
      y: 150,
      width: 200,
      height: 100,
    },
    {
      id: 'pen-1',
      type: 'pen',
      color: '#dc2626',
      strokeWidth: 2,
      points: [{ x: 10, y: 20 }, { x: 30, y: 40 }],
    },
    {
      id: 'text-1',
      type: 'text',
      color: '#1e293b',
      strokeWidth: 2,
      x: 50,
      y: 50,
      text: 'Syncora Architecture',
      fontSize: 24,
    },
  ];

  const saveRes = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: { elements },
    version: 1,
  });

  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.body.success, true);
  assert.equal(saveRes.body.data.whiteboard.version, 2);
  assert.equal(saveRes.body.data.whiteboard.state.elements.length, 3);
  assert.equal(saveRes.body.data.whiteboard.updatedBy, member.user.id);

  // Verify persistence by fetching again
  const fetchRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}`,
    member.accessToken,
  );
  assert.equal(fetchRes.status, 200);
  assert.equal(fetchRes.body.data.whiteboard.version, 2);
  assert.deepEqual(fetchRes.body.data.whiteboard.state.elements, elements);
});

test('Whiteboard API: optimistic concurrency check rejects stale version with 409 CONFLICT', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  const getRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboard`,
    member.accessToken,
  );
  const boardId = getRes.body.data.whiteboard._id;

  // First save increments version from 1 to 2
  const save1 = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: { elements: [{ id: 'line-1', type: 'line', color: '#000', strokeWidth: 2, x1: 0, y1: 0, x2: 10, y2: 10 }] },
    version: 1,
  });
  assert.equal(save1.status, 200);
  assert.equal(save1.body.data.whiteboard.version, 2);

  // Stale save attempting to use version 1 again
  const staleSave = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: { elements: [] },
    version: 1, // Stale! Current version is 2
  });

  assert.equal(staleSave.status, 409);
  assert.equal(staleSave.body.error.code, 'CONFLICT');
});

test('Whiteboard API: clear board resets state to empty elements', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  const getRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboard`,
    member.accessToken,
  );
  const boardId = getRes.body.data.whiteboard._id;

  // Save non-empty state
  await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: { elements: [{ id: 'rect-1', type: 'rectangle', color: '#000', strokeWidth: 2, x: 0, y: 0, width: 50, height: 50 }] },
  });

  // Clear board
  const clearRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/clear`,
    member.accessToken,
  );
  assert.equal(clearRes.status, 200);
  assert.deepEqual(clearRes.body.data.whiteboard.state.elements, []);
  assert.equal(clearRes.body.data.whiteboard.version, 3);
});

test('Whiteboard API: unauthenticated request is rejected with 401', async () => {
  const { workspaceId } = await createWorkspaceWithMembers();

  const response = await request(app).get(`/api/workspaces/${workspaceId}/whiteboard`);
  assert.equal(response.status, 401);
});

test('Whiteboard API: non-member access is rejected with 404 (isolation)', async () => {
  const { nonMember, workspaceId } = await createWorkspaceWithMembers();

  const response = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/whiteboard`,
    nonMember.accessToken,
  );
  assert.equal(response.status, 404);
});

test('Whiteboard API: cross-workspace isolation prevents accessing another workspace board', async () => {
  const { owner, workspaceId: ws1Id } = await createWorkspaceWithMembers();

  const ws2Res = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Second Workspace' });
  const ws2Id = ws2Res.body.data.workspace._id;

  const ws1BoardRes = await authorizedRequest('get', `/api/workspaces/${ws1Id}/whiteboard`, owner.accessToken);
  const ws1BoardId = ws1BoardRes.body.data.whiteboard._id;

  // Attempt to access ws1Board using ws2 workspaceId
  const crossGet = await authorizedRequest(
    'get',
    `/api/workspaces/${ws2Id}/whiteboards/${ws1BoardId}`,
    owner.accessToken,
  );
  assert.equal(crossGet.status, 404);

  // Attempt to update ws1Board using ws2 workspaceId
  const crossPut = await authorizedRequest(
    'put',
    `/api/workspaces/${ws2Id}/whiteboards/${ws1BoardId}/state`,
    owner.accessToken,
  ).send({
    state: { elements: [] },
  });
  assert.equal(crossPut.status, 404);
});

test('Whiteboard API: rejects invalid payload, out-of-bounds coordinates, and script tags', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/whiteboard`, member.accessToken);
  const boardId = getRes.body.data.whiteboard._id;

  // 1. Script tag injection in text element
  const scriptRes = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: {
      elements: [
        {
          id: 'bad-text',
          type: 'text',
          text: '<script>alert("xss")</script>',
          color: '#000',
          strokeWidth: 2,
        },
      ],
    },
  });
  assert.equal(scriptRes.status, 400);

  // 2. Out-of-bounds coordinate
  const oobRes = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: {
      elements: [
        {
          id: 'oob-rect',
          type: 'rectangle',
          color: '#000',
          strokeWidth: 2,
          x: 999999999, // Exceeds MAX_COORD (1,000,000)
          y: 0,
          width: 100,
          height: 100,
        },
      ],
    },
  });
  assert.equal(oobRes.status, 400);

  // 3. Invalid element type
  const badTypeRes = await authorizedRequest(
    'put',
    `/api/workspaces/${workspaceId}/whiteboards/${boardId}/state`,
    member.accessToken,
  ).send({
    state: {
      elements: [
        {
          id: 'bad-type',
          type: 'unsupported-tool',
          color: '#000',
          strokeWidth: 2,
        },
      ],
    },
  });
  assert.equal(badTypeRes.status, 400);
});

