import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'meeting-artifacts-test-access-secret-only';

const testStorageDir = path.join(
  os.tmpdir(),
  `syncora-artifacts-storage-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
);

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { User },
  { Workspace },
  { WorkspaceMember },
  { Meeting },
  { MeetingParticipant },
  { Task },
  { Note },
  { FileRecord },
  { WorkspaceActivity },
  { LocalStorageProvider },
  { setStorageProvider, resetStorageProvider },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/User.js'),
  import('../models/Workspace.js'),
  import('../models/WorkspaceMember.js'),
  import('../models/Meeting.js'),
  import('../models/MeetingParticipant.js'),
  import('../models/Task.js'),
  import('../models/Note.js'),
  import('../models/FileRecord.js'),
  import('../models/WorkspaceActivity.js'),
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

function authorizedRequest(method, urlPath, accessToken) {
  return request(app)[method](urlPath).set('Authorization', `Bearer ${accessToken}`);
}

async function setupFixture() {
  const owner = await registerUser('owner@example.com', 'Owner User');
  const member = await registerUser('member@example.com', 'Member User');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsARes = await authorizedRequest('post', '/api/workspaces', owner.accessToken).send({
    name: 'Product Alpha',
    description: 'Primary product workspace',
  });
  assert.equal(wsARes.status, 201);
  const workspaceA = wsARes.body.data.workspace;

  await WorkspaceMember.create({
    workspaceId: workspaceA._id,
    userId: member.user.id,
    role: 'member',
    status: 'active',
    invitedBy: owner.user.id,
    joinedAt: new Date(),
  });

  const wsBRes = await authorizedRequest('post', '/api/workspaces', outsider.accessToken).send({
    name: 'External Workspace',
    description: 'Separate workspace',
  });
  assert.equal(wsBRes.status, 201);
  const workspaceB = wsBRes.body.data.workspace;

  const meetingARes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/meetings`,
    owner.accessToken,
  ).send({ title: 'Architecture Review' });
  assert.equal(meetingARes.status, 201);
  const meetingA = meetingARes.body.data.meeting;

  const meetingBRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceB._id}/meetings`,
    outsider.accessToken,
  ).send({ title: 'External Sync' });
  assert.equal(meetingBRes.status, 201);
  const meetingB = meetingBRes.body.data.meeting;

  return { owner, member, outsider, workspaceA, workspaceB, meetingA, meetingB };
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
    Meeting.deleteMany({}),
    MeetingParticipant.deleteMany({}),
    Task.deleteMany({}),
    Note.deleteMany({}),
    FileRecord.deleteMany({}),
    WorkspaceActivity.deleteMany({}),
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

test('links tasks, notes, and files to a meeting, filters by sourceMeetingId, and returns meeting artifacts', async () => {
  const { owner, member, outsider, workspaceA, meetingA } = await setupFixture();

  // Unlinked items should not appear in meeting-filtered queries
  await authorizedRequest('post', `/api/workspaces/${workspaceA._id}/tasks`, owner.accessToken).send({
    title: 'Standalone Task',
  });
  await authorizedRequest('post', `/api/workspaces/${workspaceA._id}/notes`, owner.accessToken).send({
    title: 'Standalone Note',
    content: 'Not linked to any meeting',
  });

  // Create meeting-linked task (member allowed)
  const taskRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/tasks`,
    member.accessToken,
  ).send({
    title: 'Follow up on WebRTC metrics',
    description: 'Capture diagnostics in workspace board',
    priority: 'high',
    sourceMeetingId: meetingA._id,
  });
  assert.equal(taskRes.status, 201);
  assert.equal(taskRes.body.data.task.source, 'meeting-linked');
  assert.equal(taskRes.body.data.task.sourceMeetingId, meetingA._id);

  // Create meeting-linked note
  const noteRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/notes`,
    member.accessToken,
  ).send({
    title: 'Architecture Review Decisions',
    content: 'Agreed to add Kanban status tracking.',
    sourceMeetingId: meetingA._id,
  });
  assert.equal(noteRes.status, 201);
  assert.equal(noteRes.body.data.note.sourceMeetingId, meetingA._id);

  // Upload meeting-linked file
  const fileRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/files`,
    member.accessToken,
  )
    .field('sourceMeetingId', meetingA._id)
    .attach('file', Buffer.from('diagram-spec-v1'), 'architecture-diagram.txt');
  assert.equal(fileRes.status, 201);
  assert.equal(fileRes.body.data.file.sourceMeetingId, meetingA._id);

  // Filter workspace lists by ?sourceMeetingId=<id>
  const filteredTasksRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceA._id}/tasks?sourceMeetingId=${meetingA._id}`,
    owner.accessToken,
  );
  assert.equal(filteredTasksRes.status, 200);
  assert.equal(filteredTasksRes.body.data.tasks.length, 1);
  assert.equal(filteredTasksRes.body.data.tasks[0]._id, taskRes.body.data.task._id);

  const filteredNotesRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceA._id}/notes?sourceMeetingId=${meetingA._id}`,
    owner.accessToken,
  );
  assert.equal(filteredNotesRes.status, 200);
  assert.equal(filteredNotesRes.body.data.notes.length, 1);
  assert.equal(filteredNotesRes.body.data.notes[0]._id, noteRes.body.data.note._id);

  const filteredFilesRes = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceA._id}/files?sourceMeetingId=${meetingA._id}`,
    owner.accessToken,
  );
  assert.equal(filteredFilesRes.status, 200);
  assert.equal(filteredFilesRes.body.data.files.length, 1);
  assert.equal(filteredFilesRes.body.data.files[0]._id, fileRes.body.data.file._id);

  // GET /api/meetings/:meetingId/artifacts as active workspace member
  const artifactsRes = await authorizedRequest(
    'get',
    `/api/meetings/${meetingA._id}/artifacts`,
    member.accessToken,
  );
  assert.equal(artifactsRes.status, 200);
  assert.equal(artifactsRes.body.data.meeting._id, meetingA._id);
  assert.equal(artifactsRes.body.data.tasks.length, 1);
  assert.equal(artifactsRes.body.data.notes.length, 1);
  assert.equal(artifactsRes.body.data.files.length, 1);
  assert.equal(artifactsRes.body.data.tasks[0].title, 'Follow up on WebRTC metrics');
  assert.equal(artifactsRes.body.data.notes[0].title, 'Architecture Review Decisions');
  assert.equal(artifactsRes.body.data.files[0].filename, 'architecture-diagram.txt');

  // Verify activity entries recorded sourceMeetingId metadata
  const activities = await WorkspaceActivity.find({ workspaceId: workspaceA._id }).lean();
  const taskActivity = activities.find(
    (a) => a.type === 'task:created' && String(a.metadata?.taskId) === taskRes.body.data.task._id,
  );
  const noteActivity = activities.find(
    (a) => a.type === 'note:created' && String(a.metadata?.noteId) === noteRes.body.data.note._id,
  );
  const fileActivity = activities.find(
    (a) => a.type === 'file:uploaded' && String(a.metadata?.fileId) === fileRes.body.data.file._id,
  );
  assert.equal(String(taskActivity?.metadata?.sourceMeetingId), meetingA._id);
  assert.equal(String(noteActivity?.metadata?.sourceMeetingId), meetingA._id);
  assert.equal(String(fileActivity?.metadata?.sourceMeetingId), meetingA._id);

  // Outsider cannot read meeting artifacts (hidden as 404)
  const outsiderRes = await authorizedRequest(
    'get',
    `/api/meetings/${meetingA._id}/artifacts`,
    outsider.accessToken,
  );
  assert.equal(outsiderRes.status, 404);
});

test('rejects cross-workspace sourceMeetingId on tasks, notes, and file uploads without writing files', async () => {
  const { owner, workspaceA, meetingB } = await setupFixture();

  const badTaskRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/tasks`,
    owner.accessToken,
  ).send({
    title: 'Cross-workspace leak task',
    sourceMeetingId: meetingB._id,
  });
  assert.equal(badTaskRes.status, 400);
  assert.equal(badTaskRes.body.error.code, 'INVALID_MEETING');

  const badNoteRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/notes`,
    owner.accessToken,
  ).send({
    title: 'Cross-workspace leak note',
    sourceMeetingId: meetingB._id,
  });
  assert.equal(badNoteRes.status, 400);
  assert.equal(badNoteRes.body.error.code, 'INVALID_MEETING');

  const badFileRes = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceA._id}/files`,
    owner.accessToken,
  )
    .field('sourceMeetingId', meetingB._id)
    .attach('file', Buffer.from('should-not-persist'), 'blocked.txt');
  assert.equal(badFileRes.status, 400);
  assert.equal(badFileRes.body.error.code, 'INVALID_MEETING');

  // Ensure no file record or disk file was persisted
  const count = await FileRecord.countDocuments({ workspaceId: workspaceA._id });
  assert.equal(count, 0);
  const storedEntries = fs.readdirSync(testStorageDir);
  assert.equal(storedEntries.length, 0);
});
