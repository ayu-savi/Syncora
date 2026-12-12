import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import test, { after, before, beforeEach } from 'node:test';
import express from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'security-hardening-test-secret-only-123';

const testStorageDir = path.join(
  os.tmpdir(),
  `syncora-security-storage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
);

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Task },
  { Note },
  { FileRecord },
  { Meeting },
  { LocalStorageProvider },
  { S3StorageProvider },
  { createStorageProviderFromEnv, resetStorageProvider, setStorageProvider },
  { createRateLimiter },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Task.js'),
  import('../models/Note.js'),
  import('../models/FileRecord.js'),
  import('../models/Meeting.js'),
  import('../lib/storage/localStorage.js'),
  import('../lib/storage/s3Storage.js'),
  import('../lib/storage/storageService.js'),
  import('../middleware/rateLimiters.js'),
]);

const testStorage = new LocalStorageProvider({ baseDir: testStorageDir });
setStorageProvider(testStorage);

const testPassword = 'correct horse battery staple';
let mongoServer;

async function registerUser(email, name = 'Security User') {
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

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Workspace.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    Task.deleteMany({}),
    Note.deleteMany({}),
    FileRecord.deleteMany({}),
    Meeting.deleteMany({}),
  ]);
  if (fs.existsSync(testStorageDir)) {
    fs.rmSync(testStorageDir, { recursive: true, force: true });
  }
  fs.mkdirSync(testStorageDir, { recursive: true });
});

after(async () => {
  resetStorageProvider();
  if (fs.existsSync(testStorageDir)) {
    fs.rmSync(testStorageDir, { recursive: true, force: true });
  }
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

test('sets Helmet HTTP security headers on API responses', async () => {
  const response = await request(app).get('/api');
  assert.equal(response.status, 200);
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['x-frame-options'], 'SAMEORIGIN');
  assert.equal(response.headers['x-dns-prefetch-control'], 'off');
  assert.equal(response.headers['x-powered-by'], undefined);
});

test('enforces rate limit responses cleanly when enabled', async () => {
  const limitedApp = express();
  limitedApp.post(
    '/auth/login',
    createRateLimiter({
      windowMs: 60000,
      max: 2,
      code: 'AUTH_RATE_LIMIT_EXCEEDED',
      message: 'Too many auth attempts',
      forceEnable: true,
    }),
    (_req, res) => res.json({ success: true }),
  );

  assert.equal((await request(limitedApp).post('/auth/login')).status, 200);
  assert.equal((await request(limitedApp).post('/auth/login')).status, 200);

  const throttled = await request(limitedApp).post('/auth/login');
  assert.equal(throttled.status, 429);
  assert.equal(throttled.body.success, false);
  assert.equal(throttled.body.error.code, 'AUTH_RATE_LIMIT_EXCEEDED');
});

test('cleans up physical stored files on deleteFile (idempotently) and cascades on deleteWorkspace', async () => {
  const owner = await registerUser('owner-cleanup@example.com', 'Cleanup Owner');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken).send({
    name: 'Cleanup Test Workspace',
  });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  // Upload two files
  const file1Res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, owner.accessToken)
    .attach('file', Buffer.from('file-one-contents'), 'first.txt');
  assert.equal(file1Res.status, 201);
  const file1Id = file1Res.body.data.file._id;
  const file1Record = await FileRecord.findById(file1Id).lean();
  assert.equal(await testStorage.fileExists(file1Record.storageKey), true);

  // Deleting single file removes physical object from storage
  const delFileRes = await authorizedRequest(
    'delete',
    `/api/workspaces/${workspaceId}/files/${file1Id}`,
    owner.accessToken,
  );
  assert.equal(delFileRes.status, 200);
  assert.equal(await testStorage.fileExists(file1Record.storageKey), false);

  // Create second file plus task, note, meeting to verify workspace cascade cleanup
  const file2Res = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, owner.accessToken)
    .attach('file', Buffer.from('file-two-contents'), 'second.txt');
  assert.equal(file2Res.status, 201);
  const file2Record = await FileRecord.findById(file2Res.body.data.file._id).lean();
  assert.equal(await testStorage.fileExists(file2Record.storageKey), true);

  await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, owner.accessToken).send({
    title: 'Cascade task',
  });
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, owner.accessToken).send({
    title: 'Cascade note',
    content: 'Body',
  });
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/meetings`, owner.accessToken).send({
    title: 'Cascade meeting',
  });

  // Delete workspace -> cleans remaining physical file AND marks child records deletedAt
  const delWsRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}`, owner.accessToken);
  assert.equal(delWsRes.status, 200);

  assert.equal(await testStorage.fileExists(file2Record.storageKey), false);
  assert.equal(await Task.countDocuments({ workspaceId, deletedAt: null }), 0);
  assert.equal(await Note.countDocuments({ workspaceId, deletedAt: null }), 0);
  assert.equal(await FileRecord.countDocuments({ workspaceId, deletedAt: null }), 0);
  assert.equal(await Meeting.countDocuments({ workspaceId, deletedAt: null }), 0);
  assert.equal(await WorkspaceMember.countDocuments({ workspaceId, status: 'active', deletedAt: null }), 0);
});

test('validates STORAGE_DRIVER configuration and supports S3StorageProvider operations', async () => {
  const missingS3Env = {
    ...process.env,
    NODE_ENV: 'test',
    DOTENV_CONFIG_PATH: 'nonexistent-env-file',
    STORAGE_DRIVER: 's3',
    S3_BUCKET: '',
    S3_ACCESS_KEY_ID: '',
    S3_SECRET_ACCESS_KEY: '',
  };
  const backendRootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const badResult = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import('./src/config/env.js')"],
    { cwd: backendRootDir, encoding: 'utf8', env: missingS3Env },
  );
  assert.notEqual(badResult.status, 0);
  assert.match(badResult.stderr, /S3_BUCKET/);

  const validS3Provider = createStorageProviderFromEnv({
    STORAGE_DRIVER: 's3',
    S3_BUCKET: 'syncora-test-bucket',
    S3_REGION: 'us-east-1',
    S3_ENDPOINT: 'http://localhost:9000',
    S3_ACCESS_KEY_ID: 'test-access-key',
    S3_SECRET_ACCESS_KEY: 'test-secret-key',
  });
  assert.ok(validS3Provider instanceof S3StorageProvider);

  // Verify S3StorageProvider command lifecycle against a stubbed S3 client
  const store = new Map();
  const stubS3 = new S3StorageProvider({
    bucket: 'syncora-test-bucket',
    client: {
      async send(command) {
        const name = command.constructor.name;
        const key = command.input.Key;
        if (name === 'PutObjectCommand') {
          store.set(key, Buffer.from(command.input.Body));
          return {};
        }
        if (name === 'HeadObjectCommand') {
          if (!store.has(key)) {
            const err = new Error('Not found');
            err.$metadata = { httpStatusCode: 404 };
            throw err;
          }
          return {};
        }
        if (name === 'GetObjectCommand') {
          return { Body: Readable.from([store.get(key)]) };
        }
        if (name === 'DeleteObjectCommand') {
          store.delete(key);
          return {};
        }
        throw new Error(`Unexpected command: ${name}`);
      },
    },
  });

  await stubS3.saveFile({
    storageKey: 'ws-1/sample.txt',
    buffer: Buffer.from('hello-s3'),
    mimeType: 'text/plain',
  });
  assert.equal(await stubS3.fileExists('ws-1/sample.txt'), true);
  assert.equal((await stubS3.getFileBuffer('ws-1/sample.txt')).toString(), 'hello-s3');
  await stubS3.deleteFile('ws-1/sample.txt');
  assert.equal(await stubS3.fileExists('ws-1/sample.txt'), false);
  // Idempotent delete on already missing object
  await stubS3.deleteFile('ws-1/sample.txt');
});
