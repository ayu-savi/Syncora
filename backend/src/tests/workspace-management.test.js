import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'workspace-mgmt-test-access-signing-secret';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Session },
  { User },
  { Workspace },
  { WorkspaceMember },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Session.js'),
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

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-workspace-mgmt-test'));
  await Promise.all([
    User.init(),
    Session.init(),
    Workspace.init(),
    WorkspaceMember.init(),
  ]);
});

beforeEach(async () => {
  await Promise.all([
    Session.deleteMany({}),
    WorkspaceMember.deleteMany({}),
    Workspace.deleteMany({}),
    User.deleteMany({}),
  ]);
});

after(async () => {
  await disconnectDatabase();
  await mongoServer?.stop();
});

test('workspace member listing returns safe user details for active members', async () => {
  const owner = await registerUser('owner@syncora.test', 'Alice Owner');
  const invited = await registerUser('colleague@syncora.test', 'Bob Colleague');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Engineering' });
  const workspaceId = created.body.data.workspace._id;

  // Add colleague
  const addRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'colleague@syncora.test', role: 'member' });
  assert.equal(addRes.status, 201);
  assert.equal(addRes.body.data.member.role, 'member');
  assert.equal(addRes.body.data.member.user.email, 'colleague@syncora.test');
  assert.equal(addRes.body.data.member.user.passwordHash, undefined);

  // List members as owner
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, owner.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.data.members.length, 2);

  const ownerMember = listRes.body.data.members.find((m) => m.role === 'owner');
  const regularMember = listRes.body.data.members.find((m) => m.role === 'member');
  assert.ok(ownerMember);
  assert.ok(regularMember);
  assert.equal(ownerMember.user.name, 'Alice Owner');
  assert.equal(regularMember.user.name, 'Bob Colleague');

  // List members as regular member
  const memberListRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, invited.accessToken);
  assert.equal(memberListRes.status, 200);
  assert.equal(memberListRes.body.data.members.length, 2);

  // Non-member gets 404
  const nonMember = await registerUser('outsider@syncora.test', 'Outsider');
  const outsiderRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, nonMember.accessToken);
  assert.equal(outsiderRes.status, 404);
  assert.equal(outsiderRes.body.error.code, 'NOT_FOUND');
});

test('only owner and admin can add members; regular members cannot add members', async () => {
  const owner = await registerUser('owner@syncora.test', 'Owner');
  const admin = await registerUser('admin@syncora.test', 'Admin');
  const member = await registerUser('member@syncora.test', 'Member');
  const userToAdd = await registerUser('target@syncora.test', 'Target');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Alpha Team' });
  const workspaceId = created.body.data.workspace._id;

  // Add admin
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin@syncora.test', role: 'admin' });

  // Add regular member
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });

  // Regular member tries to add user -> 403
  const failAdd = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, member.accessToken)
    .send({ email: 'target@syncora.test', role: 'member' });
  assert.equal(failAdd.status, 403);
  assert.equal(failAdd.body.error.code, 'FORBIDDEN');

  // Admin adds user -> 201
  const successAdd = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, admin.accessToken)
    .send({ email: 'target@syncora.test', role: 'member' });
  assert.equal(successAdd.status, 201);
  assert.equal(successAdd.body.data.member.user.email, 'target@syncora.test');
});

test('adding nonexistent user returns 404, duplicate member returns 409, owner role rejected', async () => {
  const owner = await registerUser('owner@syncora.test', 'Owner');
  const member = await registerUser('member@syncora.test', 'Member');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Test Org' });
  const workspaceId = created.body.data.workspace._id;

  // Nonexistent user
  const nonExistent = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'ghost@syncora.test', role: 'member' });
  assert.equal(nonExistent.status, 404);
  assert.equal(nonExistent.body.error.code, 'USER_NOT_FOUND');

  // Add member
  const firstAdd = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });
  assert.equal(firstAdd.status, 201);

  // Duplicate add
  const duplicate = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'MEMBER_ALREADY_EXISTS');

  // Cannot assign owner role
  const tryOwner = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'owner' });
  assert.equal(tryOwner.status, 400);
});

test('member role updates enforce hierarchy, admin restrictions, and safe ownership transfer', async () => {
  const owner = await registerUser('owner@syncora.test', 'Owner');
  const admin = await registerUser('admin@syncora.test', 'Admin');
  const member = await registerUser('member@syncora.test', 'Member');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Security Core' });
  const workspaceId = created.body.data.workspace._id;

  const adminMemberRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin@syncora.test', role: 'admin' });
  const adminMemberId = adminMemberRes.body.data.member._id;

  const regularMemberRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });
  const regularMemberId = regularMemberRes.body.data.member._id;

  // Regular member cannot change roles
  const failRole = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${regularMemberId}`, member.accessToken)
    .send({ role: 'admin' });
  assert.equal(failRole.status, 403);

  // Admin cannot promote anyone to owner
  const adminTryPromoteOwner = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${regularMemberId}`, admin.accessToken)
    .send({ role: 'owner' });
  assert.equal(adminTryPromoteOwner.status, 403);

  // Admin cannot change owner's role
  const membersList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, owner.accessToken);
  const ownerMemberId = membersList.body.data.members.find((m) => m.role === 'owner')._id;

  const adminTryDemoteOwner = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${ownerMemberId}`, admin.accessToken)
    .send({ role: 'member' });
  assert.equal(adminTryDemoteOwner.status, 403);

  // Owner cannot demote self without transfer
  const ownerSelfDemote = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${ownerMemberId}`, owner.accessToken)
    .send({ role: 'member' });
  assert.equal(ownerSelfDemote.status, 400);
  assert.equal(ownerSelfDemote.body.error.code, 'INVALID_ROLE_TRANSITION');

  // Owner promotes member to admin
  const promoteRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${regularMemberId}`, owner.accessToken)
    .send({ role: 'admin' });
  assert.equal(promoteRes.status, 200);
  assert.equal(promoteRes.body.data.member.role, 'admin');

  // Owner transfers ownership to admin
  const transferRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/members/${adminMemberId}`, owner.accessToken)
    .send({ role: 'owner' });
  assert.equal(transferRes.status, 200);
  assert.equal(transferRes.body.data.member.role, 'owner');

  // Verify previous owner is now admin
  const updatedMembers = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, admin.accessToken);
  const newOwner = updatedMembers.body.data.members.find((m) => m.role === 'owner');
  const prevOwner = updatedMembers.body.data.members.find((m) => m._id === ownerMemberId);
  assert.equal(newOwner._id, adminMemberId);
  assert.equal(prevOwner.role, 'admin');
});

test('member removal respects permissions, supports leaving, and prevents removing owner', async () => {
  const owner = await registerUser('owner@syncora.test', 'Owner');
  const admin = await registerUser('admin@syncora.test', 'Admin');
  const member = await registerUser('member@syncora.test', 'Member');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Project Space' });
  const workspaceId = created.body.data.workspace._id;

  const adminMemberRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin@syncora.test', role: 'admin' });
  const adminMemberId = adminMemberRes.body.data.member._id;

  const secondAdmin = await registerUser('admin2@syncora.test', 'Admin Two');
  const secondAdminRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin2@syncora.test', role: 'admin' });
  const secondAdminMemberId = secondAdminRes.body.data.member._id;

  const memberRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });
  const memberId = memberRes.body.data.member._id;

  const membersList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, owner.accessToken);
  const ownerMemberId = membersList.body.data.members.find((m) => m.role === 'owner')._id;

  // Cannot remove owner
  const removeOwnerRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/members/${ownerMemberId}`, owner.accessToken);
  assert.equal(removeOwnerRes.status, 400);
  assert.equal(removeOwnerRes.body.error.code, 'INVALID_OPERATION');

  // Admin cannot remove other admins
  const adminRemoveAdmin = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/members/${secondAdminMemberId}`, admin.accessToken);
  assert.equal(adminRemoveAdmin.status, 403);


  // Admin removes regular member
  const adminRemoveMember = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/members/${memberId}`, admin.accessToken);
  assert.equal(adminRemoveMember.status, 200);

  // Removed member can be re-invited/re-added by owner
  const reAdd = await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });
  assert.equal(reAdd.status, 201);
  assert.equal(reAdd.body.data.member.status, 'active');

  // Member leaves voluntarily (self-removal)
  const newMemberId = reAdd.body.data.member._id;
  const leaveRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/members/${newMemberId}`, member.accessToken);
  assert.equal(leaveRes.status, 200);

  // Verify member no longer in active member list
  const finalMembers = await authorizedRequest('get', `/api/workspaces/${workspaceId}/members`, owner.accessToken);
  assert.equal(finalMembers.body.data.members.some((m) => m._id === newMemberId), false);
});

test('workspace update and delete enforce role permissions and soft deletion', async () => {
  const owner = await registerUser('owner@syncora.test', 'Owner');
  const admin = await registerUser('admin@syncora.test', 'Admin');
  const member = await registerUser('member@syncora.test', 'Member');

  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Design Labs', description: 'Initial description' });
  const workspaceId = created.body.data.workspace._id;

  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'admin@syncora.test', role: 'admin' });
  await authorizedRequest('post', `/api/workspaces/${workspaceId}/members`, owner.accessToken)
    .send({ email: 'member@syncora.test', role: 'member' });

  // Regular member cannot update workspace
  const memberUpdate = await authorizedRequest('patch', `/api/workspaces/${workspaceId}`, member.accessToken)
    .send({ name: 'Hacked Name' });
  assert.equal(memberUpdate.status, 403);

  // Admin can update workspace
  const adminUpdate = await authorizedRequest('patch', `/api/workspaces/${workspaceId}`, admin.accessToken)
    .send({ name: 'Design Labs Pro', description: 'Updated by admin' });
  assert.equal(adminUpdate.status, 200);
  assert.equal(adminUpdate.body.data.workspace.name, 'Design Labs Pro');
  assert.equal(adminUpdate.body.data.workspace.description, 'Updated by admin');

  // Admin cannot delete workspace -> 403
  const adminDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}`, admin.accessToken);
  assert.equal(adminDelete.status, 403);

  // Owner deletes workspace -> 200
  const ownerDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}`, owner.accessToken);
  assert.equal(ownerDelete.status, 200);

  // Workspace is now soft-deleted: not in listings and detail returns 404
  const listRes = await authorizedRequest('get', '/api/workspaces', owner.accessToken);
  assert.equal(listRes.body.data.workspaces.length, 0);

  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}`, owner.accessToken);
  assert.equal(getRes.status, 404);

  // Database verification: record preserved with deletedAt timestamp
  const rawDbWorkspace = await Workspace.findById(workspaceId);
  assert.ok(rawDbWorkspace.deletedAt);
});
