import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'notes-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Note },
  { User },
  { Workspace },
  { WorkspaceMember },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Note.js'),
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
  const owner = await registerUser('owner@example.com', 'Workspace Owner');
  const admin = await registerUser('admin@example.com', 'Workspace Admin');
  const member = await registerUser('member@example.com', 'Workspace Member');
  const otherMember = await registerUser('other@example.com', 'Other Member');
  const outsider = await registerUser('outsider@example.com', 'Outsider User');

  const wsRes = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Engineering Notes', description: 'Technical notes workspace' });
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

  return {
    workspaceId,
    owner,
    admin,
    member,
    otherMember,
    outsider,
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-notes-test'));
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Note.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

test('workspace member can create, view, list, edit, and delete notes', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // 1. Create Note
  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({
      title: 'Architecture Decisions',
      content: 'We decided on MongoDB and Express 5.',
      tags: ['architecture', 'backend'],
    });

  assert.equal(createRes.status, 201);
  assert.equal(createRes.body.success, true);
  const note = createRes.body.data.note;
  assert.equal(note.title, 'Architecture Decisions');
  assert.equal(note.content, 'We decided on MongoDB and Express 5.');
  assert.deepEqual(note.tags, ['architecture', 'backend']);
  assert.equal(String(note.createdBy), String(member.user.id));
  assert.equal(note.creator.name, 'Workspace Member');
  assert.ok(note.createdAt);
  assert.ok(note.updatedAt);

  const noteId = note._id;

  // 2. Get Note by ID
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/${noteId}`, member.accessToken);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.success, true);
  assert.equal(getRes.body.data.note._id, noteId);
  assert.equal(getRes.body.data.note.title, 'Architecture Decisions');

  // 3. List Notes
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes`, member.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.success, true);
  assert.equal(listRes.body.data.notes.length, 1);
  assert.equal(listRes.body.data.notes[0]._id, noteId);

  // 4. Update Note
  const updateRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, member.accessToken)
    .send({
      title: 'Updated Decisions',
      content: 'Updated content with more details.',
    });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.body.success, true);
  assert.equal(updateRes.body.data.note.title, 'Updated Decisions');
  assert.equal(updateRes.body.data.note.content, 'Updated content with more details.');
  assert.equal(String(updateRes.body.data.note.updatedBy), String(member.user.id));

  // 5. Delete Note (Soft Delete)
  const deleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/notes/${noteId}`, member.accessToken);
  assert.equal(deleteRes.status, 200);
  assert.equal(deleteRes.body.success, true);

  // 6. Deleted Note is no longer accessible
  const getAfterDelete = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/${noteId}`, member.accessToken);
  assert.equal(getAfterDelete.status, 404);

  const listAfterDelete = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes`, member.accessToken);
  assert.equal(listAfterDelete.status, 200);
  assert.equal(listAfterDelete.body.data.notes.length, 0);

  // Verify in DB that it was soft-deleted, not removed
  const rawNote = await Note.findById(noteId);
  assert.ok(rawNote.deletedAt instanceof Date);
});

test('workspace owner and admin can edit and delete notes created by other members', async () => {
  const { workspaceId, owner, admin, member } = await createWorkspaceWithMembers();

  // Member creates a note
  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Member Note', content: 'Original text' });
  assert.equal(createRes.status, 201);
  const noteId = createRes.body.data.note._id;

  // Admin edits the note
  const adminEditRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, admin.accessToken)
    .send({ title: 'Admin Revised Title' });
  assert.equal(adminEditRes.status, 200);
  assert.equal(adminEditRes.body.data.note.title, 'Admin Revised Title');
  assert.equal(String(adminEditRes.body.data.note.updatedBy), String(admin.user.id));

  // Owner edits the note
  const ownerEditRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, owner.accessToken)
    .send({ content: 'Owner updated text' });
  assert.equal(ownerEditRes.status, 200);
  assert.equal(ownerEditRes.body.data.note.content, 'Owner updated text');

  // Owner deletes the note
  const ownerDeleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/notes/${noteId}`, owner.accessToken);
  assert.equal(ownerDeleteRes.status, 200);
});

test('regular member cannot edit or delete notes created by another member', async () => {
  const { workspaceId, member, otherMember } = await createWorkspaceWithMembers();

  // member creates note
  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Private Thoughts', content: 'Original text' });
  assert.equal(createRes.status, 201);
  const noteId = createRes.body.data.note._id;

  // otherMember can view it (collaborative workspace view)
  const viewRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/${noteId}`, otherMember.accessToken);
  assert.equal(viewRes.status, 200);

  // otherMember attempts to edit
  const editRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, otherMember.accessToken)
    .send({ title: 'Hijacked Title' });
  assert.equal(editRes.status, 403);
  assert.equal(editRes.body.error.code, 'FORBIDDEN');

  // otherMember attempts to delete
  const deleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/notes/${noteId}`, otherMember.accessToken);
  assert.equal(deleteRes.status, 403);
  assert.equal(deleteRes.body.error.code, 'FORBIDDEN');
});

test('user outside workspace cannot list, create, get, edit, or delete notes', async () => {
  const { workspaceId, member, outsider } = await createWorkspaceWithMembers();

  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Internal Note', content: 'Confidential' });
  assert.equal(createRes.status, 201);
  const noteId = createRes.body.data.note._id;

  // Outsider tries list
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes`, outsider.accessToken);
  assert.equal(listRes.status, 404);

  // Outsider tries get
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/${noteId}`, outsider.accessToken);
  assert.equal(getRes.status, 404);

  // Outsider tries create
  const postRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, outsider.accessToken)
    .send({ title: 'Intruder Note', content: 'Hacked' });
  assert.equal(postRes.status, 404);

  // Outsider tries edit
  const patchRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, outsider.accessToken)
    .send({ title: 'Changed' });
  assert.equal(patchRes.status, 404);

  // Outsider tries delete
  const delRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/notes/${noteId}`, outsider.accessToken);
  assert.equal(delRes.status, 404);
});

test('note from another workspace cannot be accessed via a different workspace route', async () => {
  const ws1 = await createWorkspaceWithMembers();

  // Create second workspace
  const user2 = await registerUser('owner2@example.com', 'Owner Two');
  const ws2Res = await authorizedRequest('post', '/api/workspaces', user2.accessToken)
    .send({ name: 'Workspace Two' });
  const ws2Id = ws2Res.body.data.workspace._id;

  // Create note in ws1
  const note1Res = await authorizedRequest('post', `/api/workspaces/${ws1.workspaceId}/notes`, ws1.owner.accessToken)
    .send({ title: 'WS1 Note', content: 'Secret 1' });
  const note1Id = note1Res.body.data.note._id;

  // Add user2 to ws1 as a member so user2 has access to both workspaces
  await authorizedRequest('post', `/api/workspaces/${ws1.workspaceId}/members`, ws1.owner.accessToken)
    .send({ email: 'owner2@example.com', role: 'member' });

  // user2 tries to access note1 through ws2 URL
  const crossGet = await authorizedRequest('get', `/api/workspaces/${ws2Id}/notes/${note1Id}`, user2.accessToken);
  assert.equal(crossGet.status, 404);

  // user2 tries to edit note1 through ws2 URL
  const crossPatch = await authorizedRequest('patch', `/api/workspaces/${ws2Id}/notes/${note1Id}`, user2.accessToken)
    .send({ title: 'Cross Exploit' });
  assert.equal(crossPatch.status, 404);

  // user2 tries to delete note1 through ws2 URL
  const crossDelete = await authorizedRequest('delete', `/api/workspaces/${ws2Id}/notes/${note1Id}`, user2.accessToken);
  assert.equal(crossDelete.status, 404);
});

test('request validation rejects invalid, empty, or oversized input', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // Blank title
  const blankRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: '   ', content: 'some text' });
  assert.equal(blankRes.status, 400);

  // Oversized title (>200 chars)
  const longTitleRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'a'.repeat(201), content: 'some text' });
  assert.equal(longTitleRes.status, 400);

  // Oversized content (>50000 chars)
  const longContentRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Valid Title', content: 'a'.repeat(50001) });
  assert.equal(longContentRes.status, 400);

  // Invalid workspaceId
  const badWsRes = await authorizedRequest('get', '/api/workspaces/not-a-valid-id/notes', member.accessToken);
  assert.equal(badWsRes.status, 400);

  // Invalid noteId
  const badNoteRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/bad-note-id`, member.accessToken);
  assert.equal(badNoteRes.status, 400);

  // Empty PATCH body
  const noteRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Valid Title', content: 'text' });
  const noteId = noteRes.body.data.note._id;

  const emptyPatch = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/notes/${noteId}`, member.accessToken)
    .send({});
  assert.equal(emptyPatch.status, 400);
});

test('deleted workspace rejects note operations', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  // Create note before workspace delete
  const noteRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, owner.accessToken)
    .send({ title: 'Pre-delete Note', content: 'text' });
  const noteId = noteRes.body.data.note._id;

  // Delete workspace
  const delWs = await authorizedRequest('delete', `/api/workspaces/${workspaceId}`, owner.accessToken);
  assert.equal(delWs.status, 200);

  // Operations on notes of deleted workspace should return 404
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes/${noteId}`, owner.accessToken);
  assert.equal(getRes.status, 404);

  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes`, owner.accessToken);
  assert.equal(listRes.status, 404);

  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, owner.accessToken)
    .send({ title: 'Post-delete Note' });
  assert.equal(createRes.status, 404);
});

test('invalid routes return 404 NOT_FOUND while valid notes routes resolve properly', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // 1. Valid notes list resolves (200)
  const validList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/notes`, member.accessToken);
  assert.equal(validList.status, 200);
  assert.equal(validList.body.success, true);
  assert.ok(Array.isArray(validList.body.data.notes));

  // 2. Valid note create resolves (201)
  const validCreate = await authorizedRequest('post', `/api/workspaces/${workspaceId}/notes`, member.accessToken)
    .send({ title: 'Regression Test Note', content: 'Regression content' });
  assert.equal(validCreate.status, 201);
  assert.equal(validCreate.body.success, true);
  const createdNoteId = validCreate.body.data.note._id;

  // 3. Unhandled sub-route under workspace returns 404 NOT_FOUND
  const nonExistentSubRoute = await authorizedRequest(
    'get',
    `/api/workspaces/${workspaceId}/nonexistent-notes-endpoint`,
    member.accessToken,
  );
  assert.equal(nonExistentSubRoute.status, 404);
  assert.equal(nonExistentSubRoute.body.success, false);
  assert.equal(nonExistentSubRoute.body.error.code, 'NOT_FOUND');
  assert.equal(nonExistentSubRoute.body.error.message, 'The requested resource was not found');

  // 4. Unhandled method or action on notes returns 404 NOT_FOUND
  const invalidAction = await authorizedRequest(
    'post',
    `/api/workspaces/${workspaceId}/notes/${createdNoteId}/nonexistent-action`,
    member.accessToken,
  );
  assert.equal(invalidAction.status, 404);
  assert.equal(invalidAction.body.success, false);
  assert.equal(invalidAction.body.error.code, 'NOT_FOUND');
  assert.equal(invalidAction.body.error.message, 'The requested resource was not found');
});


