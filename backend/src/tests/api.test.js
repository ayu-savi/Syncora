import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import request from 'supertest';
import { app } from '../app.js';
import { errorHandler } from '../middleware/errorHandler.js';
import { validate } from '../middleware/validate.js';
import { z } from 'zod';

test('API root identifies the running service', async () => {
  const response = await request(app).get('/api');

  assert.equal(response.status, 200);
  assert.equal(response.body.data.name, 'Syncora API');
});

test('local development CORS accepts the IPv4 loopback alias', async () => {
  const response = await request(app)
    .get('/api')
    .set('Origin', 'http://127.0.0.1:5173');

  assert.equal(response.headers['access-control-allow-origin'], 'http://127.0.0.1:5173');
  assert.equal(response.headers['access-control-allow-credentials'], 'true');
});

test('local development CORS accepts private LAN IP origins for mobile and Wi-Fi devices', async () => {
  const origins = [
    'http://10.210.182.63:5173',
    'http://192.168.1.100:5173',
    'http://172.20.10.4:5173',
  ];

  for (const origin of origins) {
    const response = await request(app)
      .get('/api')
      .set('Origin', origin);

    assert.equal(response.headers['access-control-allow-origin'], origin);
    assert.equal(response.headers['access-control-allow-credentials'], 'true');
  }
});

test('local development CORS rejects unknown external and public origins', async () => {
  const response = await request(app)
    .get('/api')
    .set('Origin', 'http://unauthorized-external-site.com');

  assert.equal(response.headers['access-control-allow-origin'], undefined);
});

test('health endpoint reports database readiness rather than a false success', async () => {
  const response = await request(app).get('/api/health');

  assert.ok([200, 503].includes(response.status));
  assert.ok(['connected', 'disconnected'].includes(response.body.data.database));
  assert.equal(response.body.success, response.status === 200);
});

test('unknown routes return the centralized error contract', async () => {
  const response = await request(app).get('/api/not-a-route');

  assert.equal(response.status, 404);
  assert.equal(response.body.success, false);
  assert.equal(response.body.error.code, 'NOT_FOUND');
});

test('request validation returns a structured client error', async () => {
  const testApp = express();
  testApp.use(express.json());
  testApp.post('/validate', validate({ body: z.object({ name: z.string().min(1) }) }), (_req, res) => {
    res.json({ success: true });
  });
  testApp.use(errorHandler);

  const response = await request(testApp).post('/validate').send({ name: '' });

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'VALIDATION_ERROR');
  assert.ok(response.body.error.details.length > 0);
});

test('malformed JSON is reported as a client error', async () => {
  const response = await request(app)
    .post('/api')
    .set('Content-Type', 'application/json')
    .send('{"incomplete":');

  assert.equal(response.status, 400);
  assert.equal(response.body.error.code, 'INVALID_JSON');
});

test('query validation parses, coerces, and attaches sanitized data under Express 5', async () => {
  const testApp = express();
  let capturedQuery;
  testApp.get('/query-test', validate({
    query: z.object({
      limit: z.coerce.number().int().min(1).max(100).default(20),
      channel: z.enum(['workspace', 'meeting']).default('workspace'),
    }),
  }), (req, res) => {
    capturedQuery = req.query;
    res.json({ success: true, data: req.query });
  });
  testApp.use(errorHandler);

  const response = await request(testApp).get('/query-test?limit=50&channel=workspace');
  assert.equal(response.status, 200);
  assert.equal(response.body.data.limit, 50);
  assert.equal(response.body.data.channel, 'workspace');
  assert.equal(capturedQuery.limit, 50);

  const invalidResponse = await request(testApp).get('/query-test?limit=999');
  assert.equal(invalidResponse.status, 400);
  assert.equal(invalidResponse.body.error.code, 'VALIDATION_ERROR');
});
