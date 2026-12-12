import assert from 'node:assert/strict';
import test from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { app } from '../app.js';
import { connectDatabase, disconnectDatabase, getDatabaseStatus } from '../config/database.js';

test('MongoDB configuration can establish and close a real database connection', async () => {
  const mongoServer = await MongoMemoryServer.create();

  try {
    await connectDatabase(mongoServer.getUri('syncora-test'));
    assert.equal(getDatabaseStatus(), 'connected');

    const response = await request(app).get('/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.body.data.database, 'connected');
  } finally {
    await disconnectDatabase();
    await mongoServer.stop();
  }

  assert.equal(getDatabaseStatus(), 'disconnected');
});
