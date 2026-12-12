import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { Server } from 'socket.io';
import { io as createClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'workspace-presence-test-access-signing-secret';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { User },
  { Workspace },
  { WorkspaceMember },
  { createSocketAuthenticationMiddleware },
  { setSocketServer, registerSocketHandlers, clearWorkspacePresence, clearWhiteboardPresence, getWorkspacePresence },
  { createMessageService },
  { createWhiteboardService },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../socket/middleware/authenticateSocket.js'),
  import('../socket/socketService.js'),
  import('../services/messageService.js'),
  import('../services/whiteboardService.js'),
]);

const testPassword = 'correct horse battery staple';
let mongoServer;
let httpServer;
let socketServer;
let socketServerUrl;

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

function connectSocket(accessToken) {
  return new Promise((resolve, reject) => {
    const socket = createClient(socketServerUrl, {
      auth: { accessToken },
      reconnection: false,
      timeout: 3000,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(error);
    });
  });
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());

  httpServer = createServer(app);
  socketServer = new Server(httpServer);
  socketServer.use(createSocketAuthenticationMiddleware());
  setSocketServer(socketServer);
  registerSocketHandlers(
    socketServer,
    () => createMessageService(),
    () => createWhiteboardService(),
  );

  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  socketServerUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  if (socketServer) {
    await new Promise((resolve) => socketServer.close(resolve));
  }
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  clearWorkspacePresence();
  clearWhiteboardPresence();
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

async function createWorkspaceFixture() {
  const userA = await registerUser('alice-presence@example.com', 'Alice Presence');
  const userB = await registerUser('bob-presence@example.com', 'Bob Presence');
  const outsider = await registerUser('outsider-presence@example.com', 'Outsider Presence');

  const createWsRes = await authorizedRequest('post', '/api/workspaces', userA.accessToken)
    .send({ name: 'Presence Test WS' });
  assert.equal(createWsRes.status, 201);
  const workspaceId = String(createWsRes.body.data.workspace._id);

  const addMemberRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    userA.accessToken,
  ).send({ email: userB.user.email, role: 'member' });
  assert.equal(addMemberRes.status, 201);

  return { userA, userB, outsider, workspaceId };
}

test('authorized workspace member can join workspace room and receives initial presence', async () => {
  const { userA, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);

  try {
    const joinRes = await new Promise((resolve) => {
      socketA.emit('workspace:join', { workspaceId }, resolve);
    });

    assert.equal(joinRes.success, true);
    assert.equal(joinRes.workspaceId, workspaceId);
    assert.equal(Array.isArray(joinRes.members), true);
    assert.equal(joinRes.members.length, 1);
    assert.equal(joinRes.members[0].userId, userA.user.id);
    assert.equal(joinRes.members[0].name, 'Alice Presence');
    assert.equal(joinRes.members[0].email, 'alice-presence@example.com');
    assert.ok(joinRes.members[0].color);

    const inMemory = getWorkspacePresence(workspaceId);
    assert.equal(inMemory.length, 1);
    assert.equal(inMemory[0].userId, userA.user.id);
  } finally {
    socketA.close();
  }
});

test('unauthorized non-member join is rejected and does not join presence', async () => {
  const { outsider, workspaceId } = await createWorkspaceFixture();
  const socketOutsider = await connectSocket(outsider.accessToken);

  try {
    const joinRes = await new Promise((resolve) => {
      socketOutsider.emit('workspace:join', { workspaceId }, resolve);
    });

    assert.equal(joinRes.success, false);
    assert.match(joinRes.error, /workspace was not found|access denied/i);

    const inMemory = getWorkspacePresence(workspaceId);
    assert.equal(inMemory.length, 0);
  } finally {
    socketOutsider.close();
  }
});

test('presence broadcasts updated member list when second member joins', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    // User A joins
    await new Promise((resolve) => {
      socketA.emit('workspace:join', { workspaceId }, resolve);
    });

    // Listen on socketA for presence update
    const presencePromise = new Promise((resolve) => {
      socketA.on('workspace:presence', resolve);
    });

    // User B joins
    const joinBRes = await new Promise((resolve) => {
      socketB.emit('workspace:join', { workspaceId }, resolve);
    });
    assert.equal(joinBRes.success, true);
    assert.equal(joinBRes.members.length, 2);

    const event = await presencePromise;
    assert.equal(event.workspaceId, workspaceId);
    assert.equal(event.members.length, 2);
    const userIds = event.members.map((m) => m.userId);
    assert.ok(userIds.includes(userA.user.id));
    assert.ok(userIds.includes(userB.user.id));
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('presence broadcasts updated member list when a member leaves', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('workspace:join', { workspaceId }, resolve));

    const presencePromise = new Promise((resolve) => {
      socketA.on('workspace:presence', resolve);
    });

    // User B leaves
    const leaveRes = await new Promise((resolve) => {
      socketB.emit('workspace:leave', { workspaceId }, resolve);
    });
    assert.equal(leaveRes.success, true);

    const event = await presencePromise;
    assert.equal(event.members.length, 1);
    assert.equal(event.members[0].userId, userA.user.id);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('presence broadcasts updated member list when a member disconnects', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('workspace:join', { workspaceId }, resolve));

    const presencePromise = new Promise((resolve) => {
      socketA.on('workspace:presence', resolve);
    });

    // User B disconnects socket
    socketB.close();

    const event = await presencePromise;
    assert.equal(event.members.length, 1);
    assert.equal(event.members[0].userId, userA.user.id);
  } finally {
    socketA.close();
  }
});

test('multi-tab: user remains online while at least one socket remains connected', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA1 = await connectSocket(userA.accessToken);
  const socketA2 = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA1.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketA2.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('workspace:join', { workspaceId }, resolve));

    // Initial state: 2 unique users online (Alice and Bob)
    const initialPresence = getWorkspacePresence(workspaceId);
    assert.equal(initialPresence.length, 2);

    // Close Tab 1 for Alice
    socketA1.close();

    // Give a short tick for server to process disconnect
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Alice is STILL online because Tab 2 (socketA2) is connected
    const presenceAfterTab1Close = getWorkspacePresence(workspaceId);
    assert.equal(presenceAfterTab1Close.length, 2);
    const userIds = presenceAfterTab1Close.map((m) => m.userId);
    assert.ok(userIds.includes(userA.user.id));
    assert.ok(userIds.includes(userB.user.id));

    // Listen on socketB for presence update when Alice's Tab 2 closes
    const presencePromise = new Promise((resolve) => {
      socketB.on('workspace:presence', resolve);
    });

    // Close Tab 2 for Alice
    socketA2.close();

    const event = await presencePromise;
    assert.equal(event.members.length, 1);
    assert.equal(event.members[0].userId, userB.user.id);
  } finally {
    socketA1.close();
    socketA2.close();
    socketB.close();
  }
});

test('repeated join and leave events are handled safely without duplicate members', async () => {
  const { userA, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);

  try {
    // Repeated joins on the same socket
    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId }, resolve));

    let presence = getWorkspacePresence(workspaceId);
    assert.equal(presence.length, 1);
    assert.equal(presence[0].userId, userA.user.id);

    // First leave decrements ref-count, user remains online
    await new Promise((resolve) => socketA.emit('workspace:leave', { workspaceId }, resolve));
    presence = getWorkspacePresence(workspaceId);
    assert.equal(presence.length, 1);

    // Second leave drops count to 0, user goes offline
    await new Promise((resolve) => socketA.emit('workspace:leave', { workspaceId }, resolve));
    presence = getWorkspacePresence(workspaceId);
    assert.equal(presence.length, 0);

    // Extra leave is a safe no-op
    await new Promise((resolve) => socketA.emit('workspace:leave', { workspaceId }, resolve));
    presence = getWorkspacePresence(workspaceId);
    assert.equal(presence.length, 0);
  } finally {
    socketA.close();
  }
});

test('cross-workspace isolation: presence events do not leak across workspaces', async () => {
  const userA = await registerUser('alice-cross@example.com', 'Alice Cross');
  const userB = await registerUser('bob-cross@example.com', 'Bob Cross');

  const wsRes1 = await authorizedRequest('post', '/api/workspaces', userA.accessToken)
    .send({ name: 'Workspace One' });
  const wsRes2 = await authorizedRequest('post', '/api/workspaces', userB.accessToken)
    .send({ name: 'Workspace Two' });

  const ws1 = String(wsRes1.body.data.workspace._id);
  const ws2 = String(wsRes2.body.data.workspace._id);

  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    let socketAReceivedWs2Event = false;
    socketA.on('workspace:presence', (event) => {
      if (event.workspaceId === ws2) {
        socketAReceivedWs2Event = true;
      }
    });

    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId: ws1 }, resolve));
    await new Promise((resolve) => socketB.emit('workspace:join', { workspaceId: ws2 }, resolve));

    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(socketAReceivedWs2Event, false);

    const ws1Presence = getWorkspacePresence(ws1);
    const ws2Presence = getWorkspacePresence(ws2);
    assert.equal(ws1Presence.length, 1);
    assert.equal(ws1Presence[0].userId, userA.user.id);
    assert.equal(ws2Presence.length, 1);
    assert.equal(ws2Presence[0].userId, userB.user.id);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('chat and whiteboard regression: presence coexists with chat and whiteboard', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    // Both join workspace
    await new Promise((resolve) => socketA.emit('workspace:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('workspace:join', { workspaceId }, resolve));

    // Both join whiteboard
    const wbResA = await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));
    const wbResB = await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId }, resolve));
    assert.equal(wbResA.success, true);
    assert.equal(wbResB.success, true);

    // Chat message received over room
    const chatPromise = new Promise((resolve) => socketB.on('workspace:message', resolve));
    await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, userA.accessToken)
      .send({ content: 'Presence + Chat test message' });

    const chatMsg = await chatPromise;
    assert.equal(chatMsg.content, 'Presence + Chat test message');

    // Both presence maps intact
    assert.equal(getWorkspacePresence(workspaceId).length, 2);
  } finally {
    socketA.close();
    socketB.close();
  }
});

