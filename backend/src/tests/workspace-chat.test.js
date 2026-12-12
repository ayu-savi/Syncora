import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { Server } from 'socket.io';
import { io as createClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'chat-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Message },
  { Workspace },
  { WorkspaceMember },
  { createAccessToken },
  { createSocketAuthenticationMiddleware },
  { setSocketServer, registerSocketHandlers },
  { createMessageService },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Message.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../utils/jwt.js'),
  import('../socket/middleware/authenticateSocket.js'),
  import('../socket/socketService.js'),
  import('../services/messageService.js'),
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
  registerSocketHandlers(socketServer, () => createMessageService());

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
  await Message.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
});

test('workspace member can send and retrieve messages', async () => {
  const owner = await registerUser('owner-chat@example.com', 'Owner User');
  const createWsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Chat Workspace' });
  assert.equal(createWsRes.status, 201);
  const workspaceId = createWsRes.body.data.workspace._id;

  // Send a message
  const sendRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, owner.accessToken)
    .send({ content: 'Hello team!' });
  assert.equal(sendRes.status, 201);
  assert.equal(sendRes.body.data.message.content, 'Hello team!');
  assert.equal(sendRes.body.data.message.sender.name, 'Owner User');

  // List messages
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/messages`, owner.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.data.messages.length, 1);
  assert.equal(listRes.body.data.messages[0].content, 'Hello team!');
});

test('non-member cannot read or send messages in another workspace', async () => {
  const owner = await registerUser('owner-chat2@example.com');
  const outsider = await registerUser('outsider-chat@example.com');
  const createWsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Private Chat WS' });
  const workspaceId = createWsRes.body.data.workspace._id;

  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/messages`, outsider.accessToken);
  assert.equal(getRes.status, 404);

  const postRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, outsider.accessToken)
    .send({ content: 'I should not be here' });
  assert.equal(postRes.status, 404);
});

test('message input validation rejects empty and oversized messages', async () => {
  const owner = await registerUser('owner-chat3@example.com');
  const createWsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Validation WS' });
  const workspaceId = createWsRes.body.data.workspace._id;

  const emptyRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, owner.accessToken)
    .send({ content: '   ' });
  assert.equal(emptyRes.status, 400);

  const oversizedRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, owner.accessToken)
    .send({ content: 'a'.repeat(5001) });
  assert.equal(oversizedRes.status, 400);
});

test('real-time chat delivery over Socket.IO to authorized members', async () => {
  const owner = await registerUser('owner-socket@example.com', 'Owner Socket');
  const member = await registerUser('member-socket@example.com', 'Member Socket');
  const createWsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Socket WS' });
  const workspaceId = createWsRes.body.data.workspace._id;

  // Add member to workspace
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member-socket@example.com', role: 'member' });

  // Connect both sockets
  const ownerSocket = await connectSocket(owner.accessToken);
  const memberSocket = await connectSocket(member.accessToken);

  try {
    // Both join workspace room
    const ownerJoinAck = await new Promise((resolve) => {
      ownerSocket.emit('workspace:join', { workspaceId }, resolve);
    });
    assert.equal(ownerJoinAck.success, true);

    const memberJoinAck = await new Promise((resolve) => {
      memberSocket.emit('workspace:join', { workspaceId }, resolve);
    });
    assert.equal(memberJoinAck.success, true);

    // Listen on memberSocket for incoming message
    const receivedMessagePromise = new Promise((resolve) => {
      memberSocket.on('workspace:message', (data) => resolve(data));
    });

    // Owner sends message via REST API
    const postRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/messages`, owner.accessToken)
      .send({ content: 'Real-time broadcast test!' });
    assert.equal(postRes.status, 201);

    // Member receives the real-time event
    const receivedMessage = await receivedMessagePromise;
    assert.equal(receivedMessage.content, 'Real-time broadcast test!');
    assert.equal(receivedMessage.sender.name, 'Owner Socket');
  } finally {
    ownerSocket.close();
    memberSocket.close();
  }
});

test('non-member cannot join workspace room over Socket.IO', async () => {
  const owner = await registerUser('owner-socket2@example.com');
  const outsider = await registerUser('outsider-socket2@example.com');
  const createWsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Secure Socket WS' });
  const workspaceId = createWsRes.body.data.workspace._id;

  const outsiderSocket = await connectSocket(outsider.accessToken);
  try {
    const joinAck = await new Promise((resolve) => {
      outsiderSocket.emit('workspace:join', { workspaceId }, resolve);
    });
    assert.equal(joinAck.success, false);
  } finally {
    outsiderSocket.close();
  }
});

