import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'workspace-test-access-signing-secret-only';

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

async function registerUser(email) {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Workspace User', email, password: testPassword });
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
  await connectDatabase(mongoServer.getUri('syncora-workspace-test'));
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

test('authenticated user creates a workspace and becomes its owner', async () => {
  const { accessToken, user } = await registerUser('workspace-owner@example.com');
  const response = await authorizedRequest('post', '/api/workspaces', accessToken)
    .send({
      name: '  Product Planning  ',
      description: '  Shared planning space  ',
      ownerId: '000000000000000000000000',
      members: ['000000000000000000000000'],
    });

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.workspace.name, 'Product Planning');
  assert.equal(response.body.data.workspace.description, 'Shared planning space');
  assert.equal(response.body.data.workspace.members, undefined);
  assert.equal(response.body.data.workspace.ownerId, undefined);
  assert.ok(response.body.data.workspace.createdAt);
  assert.ok(response.body.data.workspace.updatedAt);

  const membership = await WorkspaceMember.findOne({
    workspaceId: response.body.data.workspace._id,
  });
  assert.equal(String(membership.userId), user.id);
  assert.equal(membership.role, 'owner');
  assert.equal(membership.status, 'active');
});

test('unauthenticated workspace creation is rejected', async () => {
  const response = await request(app)
    .post('/api/workspaces')
    .send({ name: 'Private workspace' });

  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  assert.equal(await Workspace.countDocuments(), 0);
});

test('workspace listing includes only active memberships of the authenticated user', async () => {
  const firstUser = await registerUser('first@example.com');
  const secondUser = await registerUser('second@example.com');
  const firstWorkspace = await authorizedRequest(
    'post',
    '/api/workspaces',
    firstUser.accessToken,
  ).send({ name: 'First workspace' });
  const secondWorkspace = await authorizedRequest(
    'post',
    '/api/workspaces',
    secondUser.accessToken,
  ).send({ name: 'Second workspace' });

  const response = await authorizedRequest(
    'get',
    '/api/workspaces',
    firstUser.accessToken,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(
    response.body.data.workspaces.map(({ _id }) => _id),
    [firstWorkspace.body.data.workspace._id],
  );
  assert.equal(
    response.body.data.workspaces.some(
      ({ _id }) => _id === secondWorkspace.body.data.workspace._id,
    ),
    false,
  );
});

test('authenticated member can retrieve a workspace', async () => {
  const { accessToken } = await registerUser('member@example.com');
  const created = await authorizedRequest('post', '/api/workspaces', accessToken)
    .send({ name: 'Member workspace' });

  const response = await authorizedRequest(
    'get',
    `/api/workspaces/${created.body.data.workspace._id}`,
    accessToken,
  );

  assert.equal(response.status, 200);
  assert.equal(response.body.data.workspace.name, 'Member workspace');
});

test('non-member cannot retrieve another user’s workspace', async () => {
  const owner = await registerUser('owner@example.com');
  const nonMember = await registerUser('non-member@example.com');
  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Owner workspace' });

  const response = await authorizedRequest(
    'get',
    `/api/workspaces/${created.body.data.workspace._id}`,
    nonMember.accessToken,
  );

  assert.equal(response.status, 404);
  assert.equal(response.body.error.code, 'NOT_FOUND');
});

test('unauthenticated workspace retrieval is rejected', async () => {
  const owner = await registerUser('owner@example.com');
  const created = await authorizedRequest('post', '/api/workspaces', owner.accessToken)
    .send({ name: 'Protected workspace' });

  const response = await request(app)
    .get(`/api/workspaces/${created.body.data.workspace._id}`);

  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
});

test('duplicate membership for a user and workspace is prevented by the database index', async () => {
  const { accessToken, user } = await registerUser('duplicate@example.com');
  const created = await authorizedRequest('post', '/api/workspaces', accessToken)
    .send({ name: 'Unique membership workspace' });
  const duplicate = new WorkspaceMember({
    workspaceId: created.body.data.workspace._id,
    userId: user.id,
    role: 'member',
  });

  await assert.rejects(duplicate.save(), { code: 11000 });
  assert.equal(await WorkspaceMember.countDocuments(), 1);
});

test('workspace creation rejects blank, oversized, and invalid input', async (t) => {
  const { accessToken } = await registerUser('validation@example.com');
  const invalidInputs = [
    [{ name: '   ' }, 'blank name'],
    [{ name: 'x'.repeat(101) }, 'oversized name'],
    [{ name: 42 }, 'non-string name'],
  ];

  for (const [body, label] of invalidInputs) {
    await t.test(label, async () => {
      const response = await authorizedRequest(
        'post',
        '/api/workspaces',
        accessToken,
      ).send(body);

      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
      assert.equal(await Workspace.countDocuments(), 0);
    });
  }
});
