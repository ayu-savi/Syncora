import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'files-test-access-signing-secret-only';

// Create a unique temporary directory for test storage
const testStorageDir = path.join(os.tmpdir(), `syncora-test-storage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { FileRecord },
  { User },
  { Workspace },
  { WorkspaceMember },
  { LocalStorageProvider },
  { setStorageProvider, resetStorageProvider },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/FileRecord.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../lib/storage/localStorage.js'),
  import('../lib/storage/storageService.js'),
]);

const testStorage = new LocalStorageProvider({ baseDir: testStorageDir });
setStorageProvider(testStorage);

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
  const admin = await registerUser('admin@example.com', 'Workspace Admin');
  const member = await registerUser('member@example.com', 'Workspace Member');
  const otherMember = await registerUser('other@example.com', 'Other Member');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Engineering Files', description: 'Technical files workspace' });
  assert.equal(wsRes.status, 201);
  const workspaceId = wsRes.body.data.workspace._id;

  // Add admin
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin@example.com', role: 'admin' });

  // Add member
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@example.com', role: 'member' });

  // Add otherMember
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'other@example.com', role: 'member' });

  return { owner, admin, member, otherMember, outsider, workspaceId };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri());
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
  resetStorageProvider();
  // Clean up temporary test files
  try {
    if (fs.existsSync(testStorageDir)) {
      fs.rmSync(testStorageDir, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup failures
  }
});

beforeEach(async () => {
  await FileRecord.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

test('file upload and metadata persistence lifecycle', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();
  const fileContent = Buffer.from('%PDF-1.4 Spec content for workspace file');

  const uploadRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', fileContent, {
      filename: 'spec.pdf',
      contentType: 'application/pdf',
    });

  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.body.success, true);
  const file = uploadRes.body.data.file;
  assert.ok(file._id);
  assert.equal(file.filename, 'spec.pdf');
  assert.equal(file.mimeType, 'application/pdf');
  assert.equal(file.sizeBytes, fileContent.length);
  assert.equal(String(file.uploadedBy), String(member.user.id || member.user._id));
  assert.equal(file.uploader?.name, 'Workspace Member');
  // Storage key must NOT be leaked to client
  assert.equal(file.storageKey, undefined);

  // Verify in MongoDB
  const dbRecord = await FileRecord.findById(file._id);
  assert.ok(dbRecord);
  assert.equal(dbRecord.filename, 'spec.pdf');
  assert.ok(dbRecord.storageKey);
  assert.equal(dbRecord.deletedAt, null);
});

test('file listing and metadata retrieval', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  // Upload two files
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.from('Alpha report content'), {
      filename: 'alpha_report.pdf',
      contentType: 'application/pdf',
    });

  await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.from('Beta notes text'), {
      filename: 'beta_notes.txt',
      contentType: 'text/plain',
    });

  // List all files
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files`, member.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.success, true);
  assert.equal(listRes.body.data.files.length, 2);

  const fileId = listRes.body.data.files[0]._id;

  // Retrieve single file metadata
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files/${fileId}`, member.accessToken);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.data.file._id, fileId);
  assert.ok(getRes.body.data.file.filename);

  // Search filter
  const searchRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files?search=alpha`, member.accessToken);
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.data.files.length, 1);
  assert.equal(searchRes.body.data.files[0].filename, 'alpha_report.pdf');
});

test('file download returns correct content and safe headers', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();
  const rawBytes = Buffer.from('Downloadable content verification 12345');

  const uploadRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', rawBytes, {
      filename: 'verify.txt',
      contentType: 'text/plain',
    });
  assert.equal(uploadRes.status, 201);
  const fileId = uploadRes.body.data.file._id;

  const downloadRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files/${fileId}/download`, member.accessToken);

  assert.equal(downloadRes.status, 200);
  assert.match(downloadRes.headers['content-disposition'], /attachment; filename="verify\.txt"/);
  assert.equal(downloadRes.headers['x-content-type-options'], 'nosniff');
  assert.equal(downloadRes.headers['content-security-policy'], "default-src 'none'");
  const downloaded = downloadRes.text || downloadRes.body.toString();
  assert.equal(downloaded, rawBytes.toString());
});

test('file deletion permissions and soft delete enforcement', async () => {
  const { owner, admin, member, otherMember, workspaceId } = await createWorkspaceWithMembers();

  // Member uploads a file
  const uploadRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.from('Delete test file'), {
      filename: 'to_delete.txt',
      contentType: 'text/plain',
    });
  const fileId = uploadRes.body.data.file._id;

  // Other member cannot delete member's file (403)
  const forbiddenRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/files/${fileId}`, otherMember.accessToken);
  assert.equal(forbiddenRes.status, 403);
  assert.equal(forbiddenRes.body.error.code, 'FORBIDDEN');

  // Admin CAN delete member's file
  const adminDeleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/files/${fileId}`, admin.accessToken);
  assert.equal(adminDeleteRes.status, 200);
  assert.equal(adminDeleteRes.body.data.message, 'File deleted successfully');

  // Deleted file is soft-deleted in DB
  const dbRecord = await FileRecord.findById(fileId);
  assert.ok(dbRecord.deletedAt);

  // File is no longer returned in list
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files`, member.accessToken);
  assert.equal(listRes.body.data.files.length, 0);

  // File cannot be downloaded anymore (404)
  const downloadRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files/${fileId}/download`, member.accessToken);
  assert.equal(downloadRes.status, 404);

  // Owner uploads a file and deletes it
  const ownerUpload = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, owner.accessToken)
    .attach('file', Buffer.from('Owner file'), { filename: 'owner.txt', contentType: 'text/plain' });
  const ownerDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/files/${ownerUpload.body.data.file._id}`, owner.accessToken);
  assert.equal(ownerDelete.status, 200);
});

test('unauthenticated access is rejected with 401', async () => {
  const { workspaceId } = await createWorkspaceWithMembers();

  const listRes = await request(app).get(`/api/workspaces/${workspaceId}/files`);
  assert.equal(listRes.status, 401);

  const uploadRes = await request(app).post(`/api/workspaces/${workspaceId}/files`);
  assert.equal(uploadRes.status, 401);

  const getRes = await request(app).get(`/api/workspaces/${workspaceId}/files/507f1f77bcf86cd799439011`);
  assert.equal(getRes.status, 401);

  const downloadRes = await request(app).get(`/api/workspaces/${workspaceId}/files/507f1f77bcf86cd799439011/download`);
  assert.equal(downloadRes.status, 401);

  const deleteRes = await request(app).delete(`/api/workspaces/${workspaceId}/files/507f1f77bcf86cd799439011`);
  assert.equal(deleteRes.status, 401);
});

test('non-members cannot access workspace files (404 isolation)', async () => {
  const { outsider, workspaceId } = await createWorkspaceWithMembers();

  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/files`, outsider.accessToken);
  assert.equal(listRes.status, 404);

  const uploadRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, outsider.accessToken)
    .attach('file', Buffer.from('test'), { filename: 'test.txt', contentType: 'text/plain' });
  assert.equal(uploadRes.status, 404);
});

test('cross-workspace file isolation', async () => {
  const user1 = await registerUser('user1@example.com');
  const user2 = await registerUser('user2@example.com');

  const ws1 = await authorizedRequest('post', '/api/workspaces', user1.accessToken)
    .send({ name: 'Workspace One' });
  const ws2 = await authorizedRequest('post', '/api/workspaces', user2.accessToken)
    .send({ name: 'Workspace Two' });

  // User 1 uploads in Workspace 1
  const uploadRes = await authorizedRequest('post', `/api/workspaces/${ws1.body.data.workspace._id}/files`, user1.accessToken)
    .attach('file', Buffer.from('Secret Workspace 1'), { filename: 'secret.txt', contentType: 'text/plain' });
  const fileId = uploadRes.body.data.file._id;

  // User 2 cannot access Workspace 1 file through Workspace 2 URL
  const crossGet = await authorizedRequest('get', `/api/workspaces/${ws2.body.data.workspace._id}/files/${fileId}`, user2.accessToken);
  assert.equal(crossGet.status, 404);

  const crossDownload = await authorizedRequest('get', `/api/workspaces/${ws2.body.data.workspace._id}/files/${fileId}/download`, user2.accessToken);
  assert.equal(crossDownload.status, 404);

  const crossDelete = await authorizedRequest('delete', `/api/workspaces/${ws2.body.data.workspace._id}/files/${fileId}`, user2.accessToken);
  assert.equal(crossDelete.status, 404);
});

test('validation rejects empty files, disallowed types, and oversized uploads', async () => {
  const { member, workspaceId } = await createWorkspaceWithMembers();

  // Disallowed extension (.exe)
  const exeRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.from('MZ executable header'), {
      filename: 'malware.exe',
      contentType: 'application/octet-stream',
    });
  assert.equal(exeRes.status, 400);
  assert.equal(exeRes.body.error.code, 'DISALLOWED_FILE_TYPE');

  // Disallowed script extension (.sh)
  const shRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.from('#!/bin/bash\necho bad'), {
      filename: 'script.sh',
      contentType: 'text/x-shellscript',
    });
  assert.equal(shRes.status, 400);
  assert.equal(shRes.body.error.code, 'DISALLOWED_FILE_TYPE');

  // Empty file (0 bytes)
  const emptyRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', Buffer.alloc(0), {
      filename: 'empty.txt',
      contentType: 'text/plain',
    });
  assert.equal(emptyRes.status, 400);
  assert.equal(emptyRes.body.error.code, 'EMPTY_FILE');

  // Oversized file (> 10MB)
  const oversizedBuffer = Buffer.alloc(10 * 1024 * 1024 + 1024);
  const largeRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/files`, member.accessToken)
    .attach('file', oversizedBuffer, {
      filename: 'huge.pdf',
      contentType: 'application/pdf',
    });
  assert.equal(largeRes.status, 400);
  assert.equal(largeRes.body.error.code, 'FILE_TOO_LARGE');
});
