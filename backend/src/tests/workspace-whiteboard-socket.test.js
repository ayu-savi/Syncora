import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { Server } from 'socket.io';
import { io as createClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'whiteboard-socket-test-access-signing-secret';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Whiteboard },
  { User },
  { Workspace },
  { WorkspaceMember },
  { createSocketAuthenticationMiddleware },
  { setSocketServer, registerSocketHandlers, clearWhiteboardPresence },
  { createMessageService },
  { createWhiteboardService },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Whiteboard.js'),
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
  clearWhiteboardPresence();
  await Whiteboard.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

async function createWorkspaceFixture() {
  const userA = await registerUser('alice-wb@example.com', 'Alice Whiteboard');
  const userB = await registerUser('bob-wb@example.com', 'Bob Whiteboard');
  const outsider = await registerUser('outsider-wb@example.com', 'Outsider Whiteboard');

  const wsResponse = await authorizedRequest('post', '/api/workspaces', userA.accessToken)
    .send({ name: 'Realtime Space', description: 'Testing realtime collaboration' });
  assert.equal(wsResponse.status, 201);
  const workspaceId = wsResponse.body.data.workspace._id;

  const addMemberResponse = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/members`,
    userA.accessToken,
  ).send({ email: userB.user.email, role: 'member' });
  assert.equal(addMemberResponse.status, 201);

  return { userA, userB, outsider, workspaceId };
}

test('non-member cannot join whiteboard room over Socket.IO', async () => {
  const { outsider, workspaceId } = await createWorkspaceFixture();
  const socket = await connectSocket(outsider.accessToken);

  try {
    const response = await new Promise((resolve) => {
      socket.emit('whiteboard:join', { workspaceId }, resolve);
    });

    assert.equal(response.success, false);
    assert.match(response.error, /workspace was not found|access denied|forbidden/i);
  } finally {
    socket.close();
  }
});

test('member can join whiteboard room, receive active collaborators, and broadcast presence', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    // User A joins
    const joinARes = await new Promise((resolve) => {
      socketA.emit('whiteboard:join', { workspaceId }, resolve);
    });
    assert.equal(joinARes.success, true);
    assert.equal(joinARes.workspaceId, workspaceId);
    assert.equal(joinARes.collaborators.length, 0); // User A is first
    assert.equal(joinARes.self.name, 'Alice Whiteboard');
    assert.ok(joinARes.self.color);

    // Prepare User A to listen for User B's join
    const peerJoinedPromise = new Promise((resolve) => {
      socketA.once('whiteboard:user-joined', resolve);
    });

    // User B joins
    const joinBRes = await new Promise((resolve) => {
      socketB.emit('whiteboard:join', { workspaceId }, resolve);
    });
    assert.equal(joinBRes.success, true);
    assert.equal(joinBRes.collaborators.length, 1);
    assert.equal(joinBRes.collaborators[0].userId, userA.user.id);

    // User A receives notification of User B joining
    const peerJoined = await peerJoinedPromise;
    assert.equal(peerJoined.userId, userB.user.id);
    assert.equal(peerJoined.name, 'Bob Whiteboard');
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('cursor movements are broadcasted in real time to peers with user info', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId }, resolve));

    const cursorPromise = new Promise((resolve) => {
      socketB.once('whiteboard:cursor', resolve);
    });

    socketA.emit('whiteboard:cursor', { workspaceId, x: 120, y: 250 });

    const receivedCursor = await cursorPromise;
    assert.equal(receivedCursor.userId, userA.user.id);
    assert.equal(receivedCursor.name, 'Alice Whiteboard');
    assert.equal(receivedCursor.x, 120);
    assert.equal(receivedCursor.y, 250);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('live drawing and finished element updates are synchronized between collaborators', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId }, resolve));

    // Test live stroke broadcast
    const liveDrawPromise = new Promise((resolve) => {
      socketB.once('whiteboard:draw-live', resolve);
    });

    const liveElement = {
      id: 'elem-temp-1',
      type: 'pen',
      color: '#2563eb',
      points: [{ x: 10, y: 10 }, { x: 20, y: 20 }],
    };
    socketA.emit('whiteboard:draw-live', { workspaceId, element: liveElement });

    const liveReceived = await liveDrawPromise;
    assert.equal(liveReceived.userId, userA.user.id);
    assert.equal(liveReceived.element.id, 'elem-temp-1');

    // Test finished element update broadcast
    const elementUpdatePromise = new Promise((resolve) => {
      socketB.once('whiteboard:element-update', resolve);
    });

    const finalElement = {
      id: 'rect-final-1',
      type: 'rectangle',
      color: '#16a34a',
      x: 100,
      y: 100,
      width: 200,
      height: 150,
    };
    socketA.emit('whiteboard:element-update', {
      workspaceId,
      element: finalElement,
      action: 'add',
    });

    const updateReceived = await elementUpdatePromise;
    assert.equal(updateReceived.userId, userA.user.id);
    assert.equal(updateReceived.element.id, 'rect-final-1');
    assert.equal(updateReceived.action, 'add');
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('whiteboard clear event is safely broadcasted to room members', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId }, resolve));

    const clearPromise = new Promise((resolve) => {
      socketB.once('whiteboard:clear', resolve);
    });

    socketA.emit('whiteboard:clear', { workspaceId });

    const clearReceived = await clearPromise;
    assert.equal(clearReceived.userId, userA.user.id);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('disconnecting or leaving cleans up presence and notifies room peers', async () => {
  const { userA, userB, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));
    await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId }, resolve));

    const userLeftPromise = new Promise((resolve) => {
      socketA.once('whiteboard:user-left', resolve);
    });

    // User B leaves
    socketB.emit('whiteboard:leave', { workspaceId });

    const userLeft = await userLeftPromise;
    assert.equal(userLeft.userId, userB.user.id);
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('whiteboard events in Workspace 1 do not leak to Workspace 2', async () => {
  const { userA, userB, workspaceId: workspace1Id } = await createWorkspaceFixture();

  // Create Workspace 2 owned by User B
  const ws2Res = await authorizedRequest('post', '/api/workspaces', userB.accessToken)
    .send({ name: 'Workspace 2', description: 'Second workspace' });
  const workspace2Id = ws2Res.body.data.workspace._id;

  const socketA = await connectSocket(userA.accessToken);
  const socketB = await connectSocket(userB.accessToken);

  try {
    // Socket A joins Workspace 1 Whiteboard
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId: workspace1Id }, resolve));
    // Socket B joins Workspace 2 Whiteboard
    await new Promise((resolve) => socketB.emit('whiteboard:join', { workspaceId: workspace2Id }, resolve));

    let leakedEvent = false;
    socketB.on('whiteboard:element-update', () => {
      leakedEvent = true;
    });

    socketA.emit('whiteboard:element-update', {
      workspaceId: workspace1Id,
      element: { id: 'secret-rect', type: 'rectangle' },
    });

    // Wait 150ms to ensure no leaked broadcast arrives at Socket B
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(leakedEvent, false, 'Socket in workspace 2 should not receive events from workspace 1');
  } finally {
    socketA.close();
    socketB.close();
  }
});

test('outsider or unjoined socket cannot relay whiteboard cursor, draw-live, element-update, or clear events', async () => {
  const { userA, outsider, workspaceId } = await createWorkspaceFixture();
  const socketA = await connectSocket(userA.accessToken);
  const outsiderSocket = await connectSocket(outsider.accessToken);

  try {
    await new Promise((resolve) => socketA.emit('whiteboard:join', { workspaceId }, resolve));

    const relayedEvents = [];
    socketA.on('whiteboard:cursor', (d) => relayedEvents.push(['cursor', d]));
    socketA.on('whiteboard:draw-live', (d) => relayedEvents.push(['draw-live', d]));
    socketA.on('whiteboard:element-update', (d) => relayedEvents.push(['element-update', d]));
    socketA.on('whiteboard:clear', (d) => relayedEvents.push(['clear', d]));

    outsiderSocket.emit('whiteboard:cursor', { workspaceId, x: 10, y: 20 });
    outsiderSocket.emit('whiteboard:draw-live', { workspaceId, element: { id: 'forged-1', type: 'pen' } });

    const updateAck = await new Promise((resolve) => {
      outsiderSocket.emit(
        'whiteboard:element-update',
        { workspaceId, element: { id: 'forged-2', type: 'rectangle' }, action: 'add' },
        resolve,
      );
    });
    assert.equal(updateAck.success, false);
    assert.match(updateAck.error, /not in this whiteboard room/i);

    const clearAck = await new Promise((resolve) => {
      outsiderSocket.emit('whiteboard:clear', { workspaceId }, resolve);
    });
    assert.equal(clearAck.success, false);
    assert.match(clearAck.error, /not in this whiteboard room/i);

    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(relayedEvents.length, 0, 'Joined member should receive zero unauthorized whiteboard relays');
  } finally {
    socketA.close();
    outsiderSocket.close();
  }
});
