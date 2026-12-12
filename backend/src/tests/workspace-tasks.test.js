import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'tasks-test-access-signing-secret-only';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { Task },
  { User },
  { Workspace },
  { WorkspaceMember },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../models/Task.js'),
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
    .send({ name: 'Engineering Tasks', description: 'Technical tasks workspace' });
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
  await connectDatabase(mongoServer.getUri('syncora-tasks-test'));
});

after(async () => {
  await disconnectDatabase();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await Task.deleteMany({});
  await WorkspaceMember.deleteMany({});
  await Workspace.deleteMany({});
  await User.deleteMany({});
});

test('workspace member can create, view, list, edit status/priority, and delete tasks', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // 1. Create Task
  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({
      title: 'Implement Authentication',
      description: 'Add JWT auth and refresh rotation',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-11-01',
    });
  assert.equal(createRes.status, 201);
  assert.equal(createRes.body.success, true);
  const task = createRes.body.data.task;
  assert.equal(task.title, 'Implement Authentication');
  assert.equal(task.description, 'Add JWT auth and refresh rotation');
  assert.equal(task.status, 'todo');
  assert.equal(task.priority, 'high');
  assert.ok(task.dueDate.startsWith('2026-11-01'));
  assert.equal(task.creator.name, 'Workspace Member');
  assert.equal(String(task.createdBy), String(member.user._id || member.user.id));
  const taskId = task._id;

  // 2. Get Task
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks/${taskId}`, member.accessToken);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.data.task.title, 'Implement Authentication');

  // 3. List Tasks
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks`, member.accessToken);
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.data.tasks.length, 1);
  assert.equal(listRes.body.data.tasks[0]._id, taskId);

  // 4. Update status and priority
  const updateRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, member.accessToken)
    .send({
      status: 'in_progress',
      priority: 'medium',
      title: 'Implement Auth with Refresh Tokens',
    });
  assert.equal(updateRes.status, 200);
  assert.equal(updateRes.body.data.task.status, 'in_progress');
  assert.equal(updateRes.body.data.task.priority, 'medium');
  assert.equal(updateRes.body.data.task.title, 'Implement Auth with Refresh Tokens');

  // 5. Delete Task (creator can delete)
  const deleteRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${taskId}`, member.accessToken);
  assert.equal(deleteRes.status, 200);

  // 6. Task is soft deleted and no longer visible
  const getAfterDelete = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks/${taskId}`, member.accessToken);
  assert.equal(getAfterDelete.status, 404);

  const listAfterDelete = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks`, member.accessToken);
  assert.equal(listAfterDelete.status, 200);
  assert.equal(listAfterDelete.body.data.tasks.length, 0);
});

test('assignee assignment and filtering by status and assignee', async () => {
  const { workspaceId, member, otherMember } = await createWorkspaceWithMembers();

  // 1. Create task assigned to otherMember
  const task1 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({
      title: 'Frontend Kanban',
      status: 'todo',
      priority: 'low',
      assigneeId: otherMember.user._id || otherMember.user.id,
    });
  assert.equal(task1.status, 201);
  assert.equal(task1.body.data.task.assignee.name, 'Other Member');

  // 2. Create task without assignee
  const task2 = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({
      title: 'Database Backups',
      status: 'done',
      priority: 'high',
    });
  assert.equal(task2.status, 201);
  assert.equal(task2.body.data.task.assignee, null);

  // 3. Filter by status=todo
  const todoList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks?status=todo`, member.accessToken);
  assert.equal(todoList.status, 200);
  assert.equal(todoList.body.data.tasks.length, 1);
  assert.equal(todoList.body.data.tasks[0].title, 'Frontend Kanban');

  // 4. Filter by assigneeId=otherMember
  const otherMemberId = otherMember.user._id || otherMember.user.id;
  const assignedList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks?assigneeId=${otherMemberId}`, member.accessToken);
  assert.equal(assignedList.status, 200);
  assert.equal(assignedList.body.data.tasks.length, 1);
  assert.equal(assignedList.body.data.tasks[0].title, 'Frontend Kanban');

  // 5. Unassign task
  const unassignRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${task1.body.data.task._id}`, member.accessToken)
    .send({ assigneeId: null });
  assert.equal(unassignRes.status, 200);
  assert.equal(unassignRes.body.data.task.assignee, null);
});

test('rejects assignee who is not an active member of the workspace', async () => {
  const { workspaceId, member, outsider } = await createWorkspaceWithMembers();
  const outsiderId = outsider.user._id || outsider.user.id;

  // Attempt to assign outsider on create
  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({
      title: 'Task for Outsider',
      assigneeId: outsiderId,
    });
  assert.equal(createRes.status, 400);
  assert.equal(createRes.body.error.code, 'INVALID_ASSIGNEE');

  // Create valid task, then attempt to reassign to outsider
  const validTask = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Task to Reassign' });
  assert.equal(validTask.status, 201);
  const taskId = validTask.body.data.task._id;

  const patchRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, member.accessToken)
    .send({ assigneeId: outsiderId });
  assert.equal(patchRes.status, 400);
  assert.equal(patchRes.body.error.code, 'INVALID_ASSIGNEE');
});

test('workspace owner and admin can edit and delete any task; non-creator regular member cannot delete', async () => {
  const { workspaceId, member, otherMember, admin, owner } = await createWorkspaceWithMembers();

  // member creates task
  const taskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Member Task', description: 'Original task' });
  assert.equal(taskRes.status, 201);
  const taskId = taskRes.body.data.task._id;

  // otherMember can update task
  const otherMemberUpdate = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, otherMember.accessToken)
    .send({ status: 'done' });
  assert.equal(otherMemberUpdate.status, 200);
  assert.equal(otherMemberUpdate.body.data.task.status, 'done');

  // otherMember attempts to delete task -> 403 FORBIDDEN
  const otherMemberDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${taskId}`, otherMember.accessToken);
  assert.equal(otherMemberDelete.status, 403);
  assert.equal(otherMemberDelete.body.error.code, 'FORBIDDEN');

  // admin can update task
  const adminUpdate = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, admin.accessToken)
    .send({ priority: 'high' });
  assert.equal(adminUpdate.status, 200);
  assert.equal(adminUpdate.body.data.task.priority, 'high');

  // admin can delete task
  const adminDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${taskId}`, admin.accessToken);
  assert.equal(adminDelete.status, 200);

  // owner can delete another task
  const ownerTaskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Second Member Task' });
  const ownerDelete = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${ownerTaskRes.body.data.task._id}`, owner.accessToken);
  assert.equal(ownerDelete.status, 200);
});

test('user outside workspace cannot list, create, get, edit, or delete tasks', async () => {
  const { workspaceId, member, outsider } = await createWorkspaceWithMembers();

  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Private Task' });
  assert.equal(createRes.status, 201);
  const taskId = createRes.body.data.task._id;

  // Outsider tries list
  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks`, outsider.accessToken);
  assert.equal(listRes.status, 404);

  // Outsider tries get
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks/${taskId}`, outsider.accessToken);
  assert.equal(getRes.status, 404);

  // Outsider tries create
  const postRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, outsider.accessToken)
    .send({ title: 'Intruder Task' });
  assert.equal(postRes.status, 404);

  // Outsider tries edit
  const patchRes = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskId}`, outsider.accessToken)
    .send({ title: 'Hacked' });
  assert.equal(patchRes.status, 404);

  // Outsider tries delete
  const delRes = await authorizedRequest('delete', `/api/workspaces/${workspaceId}/tasks/${taskId}`, outsider.accessToken);
  assert.equal(delRes.status, 404);
});

test('task from another workspace cannot be accessed via a different workspace route', async () => {
  const ws1 = await createWorkspaceWithMembers();

  // Create second workspace
  const user2 = await registerUser('owner2@example.com', 'Owner Two');
  const ws2Res = await authorizedRequest('post', '/api/workspaces', user2.accessToken)
    .send({ name: 'Workspace Two' });
  const ws2Id = ws2Res.body.data.workspace._id;

  // Create task in ws1
  const task1Res = await authorizedRequest('post', `/api/workspaces/${ws1.workspaceId}/tasks`, ws1.owner.accessToken)
    .send({ title: 'WS1 Task' });
  const task1Id = task1Res.body.data.task._id;

  // Add ws1.owner as member of ws2 as well
  await authorizedRequest('post', `/api/workspaces/${ws2Id}/members`, user2.accessToken)
    .send({ email: 'owner@example.com', role: 'member' });

  // ws1.owner accesses ws1 task via ws2 route -> 404 NOT_FOUND
  const crossGet = await authorizedRequest('get', `/api/workspaces/${ws2Id}/tasks/${task1Id}`, ws1.owner.accessToken);
  assert.equal(crossGet.status, 404);

  const crossPatch = await authorizedRequest('patch', `/api/workspaces/${ws2Id}/tasks/${task1Id}`, ws1.owner.accessToken)
    .send({ title: 'Moved' });
  assert.equal(crossPatch.status, 404);

  const crossDel = await authorizedRequest('delete', `/api/workspaces/${ws2Id}/tasks/${task1Id}`, ws1.owner.accessToken);
  assert.equal(crossDel.status, 404);
});

test('request validation rejects invalid, empty, or oversized input', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // Blank title
  const blankRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: '   ' });
  assert.equal(blankRes.status, 400);

  // Oversized title (>200 chars)
  const longTitleRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'a'.repeat(201) });
  assert.equal(longTitleRes.status, 400);

  // Oversized description (>10000 chars)
  const longDescRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Valid', description: 'a'.repeat(10001) });
  assert.equal(longDescRes.status, 400);

  // Invalid status
  const badStatus = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Valid', status: 'invalid_status' });
  assert.equal(badStatus.status, 400);

  // Invalid priority
  const badPriority = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Valid', priority: 'extreme' });
  assert.equal(badPriority.status, 400);

  // Invalid date
  const badDate = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Valid', dueDate: 'not-a-valid-date' });
  assert.equal(badDate.status, 400);

  // Invalid workspaceId
  const badWs = await authorizedRequest('get', '/api/workspaces/not-a-valid-id/tasks', member.accessToken);
  assert.equal(badWs.status, 400);

  // Invalid taskId
  const badTaskId = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks/bad-id`, member.accessToken);
  assert.equal(badTaskId.status, 400);

  // Empty PATCH body
  const taskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Valid Task' });
  const emptyPatch = await authorizedRequest('patch', `/api/workspaces/${workspaceId}/tasks/${taskRes.body.data.task._id}`, member.accessToken)
    .send({});
  assert.equal(emptyPatch.status, 400);
});

test('deleted workspace rejects task operations', async () => {
  const { workspaceId, owner } = await createWorkspaceWithMembers();

  const taskRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, owner.accessToken)
    .send({ title: 'Pre-delete Task' });
  const taskId = taskRes.body.data.task._id;

  // Delete workspace
  const delWs = await authorizedRequest('delete', `/api/workspaces/${workspaceId}`, owner.accessToken);
  assert.equal(delWs.status, 200);

  // Operations on deleted workspace tasks return 404
  const getRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks/${taskId}`, owner.accessToken);
  assert.equal(getRes.status, 404);

  const listRes = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks`, owner.accessToken);
  assert.equal(listRes.status, 404);

  const createRes = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, owner.accessToken)
    .send({ title: 'Post-delete Task' });
  assert.equal(createRes.status, 404);
});

test('invalid routes return 404 NOT_FOUND while valid tasks routes resolve properly', async () => {
  const { workspaceId, member } = await createWorkspaceWithMembers();

  // Valid tasks list resolves
  const validList = await authorizedRequest('get', `/api/workspaces/${workspaceId}/tasks`, member.accessToken);
  assert.equal(validList.status, 200);
  assert.equal(validList.body.success, true);
  assert.ok(Array.isArray(validList.body.data.tasks));

  // Valid task create resolves
  const validCreate = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks`, member.accessToken)
    .send({ title: 'Route Resolution Task' });
  assert.equal(validCreate.status, 201);
  const taskId = validCreate.body.data.task._id;

  // Unhandled sub-route returns 404
  const nonExistent = await authorizedRequest('get', `/api/workspaces/${workspaceId}/nonexistent-tasks-route`, member.accessToken);
  assert.equal(nonExistent.status, 404);
  assert.equal(nonExistent.body.error.code, 'NOT_FOUND');

  // Unhandled action returns 404
  const invalidAction = await authorizedRequest('post', `/api/workspaces/${workspaceId}/tasks/${taskId}/invalid-action`, member.accessToken);
  assert.equal(invalidAction.status, 404);
  assert.equal(invalidAction.body.error.code, 'NOT_FOUND');
});

