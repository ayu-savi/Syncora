import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test, { after, before } from 'node:test';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as createClient } from 'socket.io-client';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'socket-test-access-signing-secret-only';

const { createAccessToken } = await import('../utils/jwt.js');
const { createSocketAuthenticationMiddleware } = await import(
  '../socket/middleware/authenticateSocket.js'
);

const httpServer = createServer();
const socketServer = new Server(httpServer);
const accessSecret = process.env.JWT_ACCESS_SECRET;
let serverUrl;
let authenticatedUserId;

socketServer.use(createSocketAuthenticationMiddleware());
socketServer.on('connection', (socket) => {
  authenticatedUserId = socket.data.userId;
});

function connect(auth) {
  return new Promise((resolve, reject) => {
    const socket = createClient(serverUrl, {
      auth,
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

function rejectedConnection(auth, expectedMessage) {
  return assert.rejects(connect(auth), (error) => (
    error.message === expectedMessage
  ));
}

before(async () => {
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  serverUrl = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => socketServer.close(resolve));
});

test('accepts a valid access token and makes the authenticated identity available', async () => {
  const socket = await connect({ accessToken: createAccessToken('socket-user-1') });
  try {
    assert.equal(authenticatedUserId, 'socket-user-1');
  } finally {
    socket.close();
  }
});

test('rejects a missing access token', async () => {
  await rejectedConnection({}, 'Authentication required');
});

test('rejects a malformed access token', async () => {
  await rejectedConnection({ accessToken: 'not-a-jwt' }, 'Invalid or expired access token');
});

test('rejects an expired access token', async () => {
  const token = jwt.sign(
    { tokenType: 'access' },
    accessSecret,
    {
      algorithm: 'HS256',
      audience: 'syncora-client',
      expiresIn: -1,
      issuer: 'syncora-api',
      subject: 'socket-user-expired',
    },
  );
  await rejectedConnection({ accessToken: token }, 'Invalid or expired access token');
});
