import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import test from 'node:test';
import express from 'express';
import request from 'supertest';
import { createLogger } from '../config/logger.js';
import { createRequestLogger } from '../middleware/requestLogger.js';

test('authentication response logs redact cookie and authorization credentials', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });
  const app = express();
  const refreshToken = 'refresh-token-regression-marker';
  const authorization = 'bearer-token-regression-marker';
  const requestCookie = 'request-cookie-regression-marker';
  const proxyAuthorization = 'proxy-authorization-regression-marker';
  const apiKey = 'api-key-regression-marker';
  const accessToken = 'access-token-header-regression-marker';

  app.use(createRequestLogger(createLogger(destination)));
  app.post('/api/auth/register', (_req, res) => {
    res.cookie('syncora_refresh', refreshToken, { httpOnly: true });
    res.json({ success: true, data: { accessToken: 'response-body-token' } });
  });

  const response = await request(app)
    .post('/api/auth/register')
    .set('Authorization', authorization)
    .set('Cookie', requestCookie)
    .set('Proxy-Authorization', proxyAuthorization)
    .set('X-API-Key', apiKey)
    .set('X-Access-Token', accessToken)
    .send({ password: 'request-body-password' });

  assert.equal(response.status, 200);
  assert.equal(output.includes(refreshToken), false);
  assert.equal(output.includes(authorization), false);
  assert.equal(output.includes(requestCookie), false);
  assert.equal(output.includes(proxyAuthorization), false);
  assert.equal(output.includes(apiKey), false);
  assert.equal(output.includes(accessToken), false);
  assert.equal(output.includes('request-body-password'), false);
  assert.equal(output.includes('response-body-token'), false);

  const log = JSON.parse(output.trim());
  assert.equal(log.req.method, 'POST');
  assert.equal(log.req.url, '/api/auth/register');
  assert.equal(log.res.statusCode, 200);
  assert.equal(log.res.headers['set-cookie'], '[REDACTED]');
});
