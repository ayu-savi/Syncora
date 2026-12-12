import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test, { after, before, beforeEach } from 'node:test';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-only-access-signing-secret-not-for-production';

const [
  { app },
  { connectDatabase, disconnectDatabase },
  { refreshCookieOptions },
  { Session },
  { User },
  { verifyPassword },
] = await Promise.all([
  import('../app.js'),
  import('../config/database.js'),
  import('../config/auth.js'),
  import('../models/Session.js'),
  import('../models/User.js'),
  import('../services/passwordService.js'),
]);

const testPassword = 'correct horse battery staple';
const testUser = {
  name: '  Syncora User  ',
  email: '  Test.User@Example.COM ',
  password: testPassword,
};
const refreshCookieName = 'syncora_refresh';
const testJwtSecret = process.env.JWT_ACCESS_SECRET;
let mongoServer;

function refreshCookie(response) {
  const setCookie = response.headers['set-cookie']?.find((cookie) => (
    cookie.startsWith(`${refreshCookieName}=`)
  ));
  assert.ok(setCookie, 'refresh cookie should be present');
  return setCookie.split(';', 1)[0];
}

function rawCookie(cookie) {
  return cookie.slice(cookie.indexOf('=') + 1);
}

function refreshRequest(cookie) {
  const req = request(app).post('/api/auth/refresh');
  return cookie ? req.set('Cookie', cookie) : req;
}

function logoutAllRequest(accessToken, cookie) {
  const req = request(app).post('/api/auth/logout-all');
  if (accessToken) {
    req.set('Authorization', `Bearer ${accessToken}`);
  }
  if (cookie) {
    req.set('Cookie', cookie);
  }
  return req;
}

async function registerUser(overrides = {}) {
  return request(app)
    .post('/api/auth/register')
    .send({ ...testUser, ...overrides });
}

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await connectDatabase(mongoServer.getUri('syncora-auth-test'));
  await Promise.all([User.init(), Session.init()]);
});

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Session.deleteMany({})]);
});

after(async () => {
  await disconnectDatabase();
  await mongoServer?.stop();
});

test('registration stores a password hash, issues a refresh cookie, and returns a safe user', async () => {
  const response = await registerUser();

  assert.equal(response.status, 201);
  assert.equal(response.body.data.user.name, 'Syncora User');
  assert.equal(response.body.data.user.email, 'test.user@example.com');
  assert.equal(response.body.data.user.passwordHash, undefined);
  assert.equal(response.body.data.refreshToken, undefined);
  assert.equal(response.body.data.accessToken.length > 0, true);
  assert.equal(response.text.includes(testPassword), false);

  const user = await User.findOne({ email: 'test.user@example.com' }).select('+passwordHash');
  assert.ok(user);
  assert.notEqual(user.passwordHash, testPassword);
  assert.equal(await verifyPassword(testPassword, user.passwordHash), true);
  assert.equal(user.toJSON().passwordHash, undefined);

  const cookie = refreshCookie(response);
  assert.match(cookie, new RegExp(`^${refreshCookieName}=`));
  assert.equal(response.text.includes(rawCookie(cookie)), false);
  assert.ok(response.headers['set-cookie'][0].includes('HttpOnly'));
  assert.ok(response.headers['set-cookie'][0].includes('SameSite=Lax'));
  assert.ok(response.headers['set-cookie'][0].includes('Path=/api/auth'));
  assert.equal(response.headers['set-cookie'][0].includes('Secure'), false);

  const storedSession = await Session.findOne({ userId: user._id }).select('+refreshTokenHash');
  assert.ok(storedSession);
  assert.ok(
    Math.abs(
      storedSession.expiresAt.getTime() - storedSession.createdAt.getTime()
        - 30 * 24 * 60 * 60 * 1000,
    ) < 1000,
  );
  assert.equal(
    storedSession.refreshTokenHash,
    createHash('sha256').update(rawCookie(cookie)).digest('hex'),
  );
  assert.notEqual(storedSession.refreshTokenHash, rawCookie(cookie));

  const expiresAt = new Date(Date.now() + 60_000);
  const cookieOptions = refreshCookieOptions(expiresAt);
  assert.equal(cookieOptions.httpOnly, true);
  assert.equal(cookieOptions.secure, false);
  assert.equal(cookieOptions.sameSite, 'lax');
  assert.equal(cookieOptions.path, '/api/auth');
  assert.equal(cookieOptions.expires, expiresAt);
  assert.ok(cookieOptions.maxAge > 0 && cookieOptions.maxAge <= 60_000);
});

test('refresh cookie is marked Secure in production', () => {
  const output = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import('./src/config/auth.js').then(({refreshCookieOptions}) => console.log(JSON.stringify(refreshCookieOptions(new Date(Date.now() + 60000)))))",
    ],
    {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: testJwtSecret,
      },
    },
  );

  assert.equal(output.status, 0, output.stderr);
  assert.equal(JSON.parse(output.stdout.trim()).secure, true);
});

test('registration normalizes email and safely rejects duplicate accounts', async () => {
  assert.equal((await registerUser()).status, 201);
  const duplicate = await registerUser({ email: 'TEST.USER@example.com' });

  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_IN_USE');
  assert.equal(duplicate.text.includes('test.user@example.com'), false);
  assert.equal(await User.countDocuments(), 1);
});

test('registration rejects missing, malformed, and weak input', async (t) => {
  const invalidInputs = [
    [{ ...testUser, name: ' ' }, 'missing name'],
    [{ ...testUser, email: 'not-an-email' }, 'invalid email'],
    [{ ...testUser, password: undefined }, 'missing password'],
    [{ ...testUser, password: 'short-pass' }, 'weak password'],
    [{ ...testUser, password: 'é'.repeat(37) }, 'password over bcrypt byte limit'],
  ];

  for (const [body, name] of invalidInputs) {
    await t.test(name, async () => {
      const response = await request(app).post('/api/auth/register').send(body);
      assert.equal(response.status, 400);
      assert.equal(response.body.error.code, 'VALIDATION_ERROR');
    });
  }
});

test('login returns an access token and a refresh cookie for a valid account', async () => {
  await registerUser();
  const response = await request(app)
    .post('/api/auth/login')
    .send({ email: 'TEST.USER@example.com', password: testPassword });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.email, 'test.user@example.com');
  assert.ok(response.body.data.accessToken);
  const claims = jwt.decode(response.body.data.accessToken);
  assert.equal(claims.exp - claims.iat, 15 * 60);
  assert.equal(claims.tokenType, 'access');
  assert.ok(refreshCookie(response));
  assert.equal(response.body.data.user.passwordHash, undefined);
  assert.equal(response.text.includes(testPassword), false);
});

test('login rejects unknown users and wrong passwords with the same safe response', async () => {
  await registerUser();
  const wrongPassword = await request(app)
    .post('/api/auth/login')
    .send({ email: testUser.email, password: 'incorrect password value' });
  const unknownUser = await request(app)
    .post('/api/auth/login')
    .send({ email: 'unknown@example.com', password: testPassword });

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownUser.status, 401);
  assert.equal(wrongPassword.body.error.code, unknownUser.body.error.code);
  assert.equal(wrongPassword.body.error.message, unknownUser.body.error.message);
});

test('refresh rotates the opaque token and rejects reuse of the previous token', async () => {
  const registered = await registerUser();
  const oldCookie = refreshCookie(registered);
  const refreshed = await refreshRequest(oldCookie);

  assert.equal(refreshed.status, 200);
  const newCookie = refreshCookie(refreshed);
  assert.notEqual(rawCookie(newCookie), rawCookie(oldCookie));
  assert.ok(refreshed.body.data.accessToken);

  const session = await Session.findOne().select('+refreshTokenHash');
  assert.equal(
    session.refreshTokenHash,
    createHash('sha256').update(rawCookie(newCookie)).digest('hex'),
  );

  const replay = await refreshRequest(oldCookie);
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'AUTH_REQUIRED');

  const currentTokenRefresh = await refreshRequest(newCookie);
  assert.equal(currentTokenRefresh.status, 200);
});

test('concurrent refresh requests can rotate a token only once', async () => {
  const registered = await registerUser();
  const cookie = refreshCookie(registered);
  const [first, second] = await Promise.all([
    refreshRequest(cookie),
    refreshRequest(cookie),
  ]);

  assert.deepEqual(
    [first.status, second.status].sort(),
    [200, 401],
  );
});

test('refresh rejects a missing or malformed refresh cookie', async () => {
  const missing = await refreshRequest();
  const malformed = await refreshRequest(`${refreshCookieName}=invalid-refresh-token`);

  assert.equal(missing.status, 401);
  assert.equal(malformed.status, 401);
  assert.equal(missing.body.error.code, 'AUTH_REQUIRED');
  assert.equal(malformed.body.error.code, 'AUTH_REQUIRED');
});

test('refresh rejects revoked sessions', async () => {
  const registered = await registerUser();
  const cookie = refreshCookie(registered);
  await Session.updateOne({}, { $set: { revokedAt: new Date() } });

  const response = await refreshRequest(cookie);
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
});

test('refresh rejects expired sessions', async () => {
  const registered = await registerUser();
  const cookie = refreshCookie(registered);
  await Session.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

  const response = await refreshRequest(cookie);
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
});

test('logout revokes the refresh session, clears its cookie, and is safe to repeat', async () => {
  const registered = await registerUser();
  const cookie = refreshCookie(registered);
  const logout = await request(app).post('/api/auth/logout').set('Cookie', cookie);

  assert.equal(logout.status, 200);
  assert.ok(logout.headers['set-cookie'][0].includes(`${refreshCookieName}=;`));
  assert.ok(logout.headers['set-cookie'][0].includes('Expires='));
  assert.ok((await Session.findOne()).revokedAt);

  const repeated = await request(app).post('/api/auth/logout');
  assert.equal(repeated.status, 200);
  assert.equal(repeated.body.success, true);
});

test('logout with a previous rotated refresh cookie revokes the current session', async () => {
  const registered = await registerUser();
  const originalCookie = refreshCookie(registered);
  const rotated = await refreshRequest(originalCookie);
  const currentCookie = refreshCookie(rotated);

  const logout = await request(app)
    .post('/api/auth/logout')
    .set('Cookie', originalCookie);

  assert.equal(logout.status, 200);
  assert.ok((await Session.findOne()).revokedAt);
  assert.equal((await refreshRequest(currentCookie)).status, 401);
});

test('authenticated logout-all revokes every session and clears the current refresh cookie', async () => {
  const registered = await registerUser();
  const firstLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: testUser.email, password: testPassword });
  const secondLogin = await request(app)
    .post('/api/auth/login')
    .send({ email: testUser.email, password: testPassword });
  const cookies = [
    refreshCookie(registered),
    refreshCookie(firstLogin),
    refreshCookie(secondLogin),
  ];

  const response = await logoutAllRequest(
    registered.body.data.accessToken,
    cookies[0],
  );

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    success: true,
    data: {},
    message: 'Logged out of all sessions',
  });
  assert.ok(response.headers['set-cookie'][0].includes(`${refreshCookieName}=;`));
  assert.ok(response.headers['set-cookie'][0].includes('Expires='));
  assert.ok(response.headers['set-cookie'][0].includes('Path=/api/auth'));

  const sessions = await Session.find({});
  assert.equal(sessions.length, 3);
  assert.ok(sessions.every((session) => session.revokedAt instanceof Date));

  for (const cookie of cookies) {
    const refreshResponse = await refreshRequest(cookie);
    assert.equal(refreshResponse.status, 401);
    assert.equal(refreshResponse.body.error.code, 'AUTH_REQUIRED');
  }
});

test('logout-all does not revoke another user’s sessions', async () => {
  const userA = await registerUser();
  const userB = await registerUser({
    name: 'Another User',
    email: 'another.user@example.com',
  });

  const logout = await logoutAllRequest(userA.body.data.accessToken);

  assert.equal(logout.status, 200);
  const userASession = await Session.findOne({ userId: userA.body.data.user.id });
  const userBSession = await Session.findOne({ userId: userB.body.data.user.id });
  assert.ok(userASession.revokedAt);
  assert.equal(userBSession.revokedAt, null);
  assert.equal((await refreshRequest(refreshCookie(userB))).status, 200);
});

test('logout-all rejects unauthenticated requests without revoking sessions', async () => {
  const registered = await registerUser();

  const response = await logoutAllRequest(null, refreshCookie(registered));

  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  assert.equal((await Session.findOne()).revokedAt, null);
});

test('logout-all succeeds when the authenticated user has no active sessions', async () => {
  const registered = await registerUser();
  await Session.updateMany({}, { $set: { revokedAt: new Date() } });

  const response = await logoutAllRequest(registered.body.data.accessToken);

  assert.equal(response.status, 200);
  assert.equal(response.body.success, true);
  assert.deepEqual(response.body.data, {});
  assert.ok(response.headers['set-cookie'][0].includes(`${refreshCookieName}=;`));
  assert.equal(await Session.countDocuments(), 1);
});

test('session expiry has a MongoDB TTL index and is also checked during refresh', async () => {
  const expiresAtIndex = Session.schema.indexes().find(([fields]) => (
    Object.keys(fields).length === 1 && fields.expiresAt === 1
  ));
  assert.equal(expiresAtIndex?.[1].expireAfterSeconds, 0);

  const registered = await registerUser();
  const cookie = refreshCookie(registered);
  await Session.updateOne({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

  const response = await refreshRequest(cookie);
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'AUTH_REQUIRED');
});

test('protected current-user route accepts valid access tokens and rejects invalid tokens', async () => {
  const registered = await registerUser();
  const accessToken = registered.body.data.accessToken;

  const valid = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${accessToken}`);
  const missing = await request(app).get('/api/auth/me');
  const malformed = await request(app)
    .get('/api/auth/me')
    .set('Authorization', 'Bearer malformed-token');
  const expiredToken = jwt.sign(
    { tokenType: 'access' },
    testJwtSecret,
    {
      algorithm: 'HS256',
      audience: 'syncora-client',
      expiresIn: -1,
      issuer: 'syncora-api',
      subject: String(valid.body.data.user.id),
    },
  );
  const expired = await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${expiredToken}`);

  assert.equal(valid.status, 200);
  assert.equal(valid.body.data.user.email, 'test.user@example.com');
  assert.equal(valid.body.data.user.passwordHash, undefined);
  for (const response of [missing, malformed, expired]) {
    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, 'AUTH_REQUIRED');
  }
});

test('signup-login lifecycle: successful registration enables immediate login with same credentials', async () => {
  const credentials = {
    name: 'New Auth User',
    email: 'new.auth.user@example.com',
    password: 'ValidPassword123!',
  };

  // 1. Register new user
  const registerRes = await request(app)
    .post('/api/auth/register')
    .send(credentials);
  assert.equal(registerRes.status, 201);
  assert.equal(registerRes.body.success, true);
  assert.equal(registerRes.body.data.user.email, credentials.email);
  assert.ok(registerRes.body.data.accessToken);

  // 2. Immediately log in with the exact same credentials
  const loginRes = await request(app)
    .post('/api/auth/login')
    .send({
      email: credentials.email,
      password: credentials.password,
    });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.success, true);
  assert.equal(loginRes.body.data.user.email, credentials.email);
  assert.ok(loginRes.body.data.accessToken);
  assert.ok(refreshCookie(loginRes));
});

test('signup-login lifecycle: duplicate email returns 409 EMAIL_IN_USE and preserves original user', async () => {
  const originalUser = {
    name: 'Original User',
    email: 'duplicate.target@example.com',
    password: 'OriginalPassword123!',
  };
  const reg1 = await request(app).post('/api/auth/register').send(originalUser);
  assert.equal(reg1.status, 201);

  // Attempt duplicate registration with case variation
  const duplicateRes = await request(app).post('/api/auth/register').send({
    name: 'Imposter User',
    email: 'DUPLICATE.TARGET@example.com',
    password: 'AnotherPassword123!',
  });
  assert.equal(duplicateRes.status, 409);
  assert.equal(duplicateRes.body.error.code, 'EMAIL_IN_USE');

  // Verify original user can still log in with original password
  const originalLogin = await request(app).post('/api/auth/login').send({
    email: originalUser.email,
    password: originalUser.password,
  });
  assert.equal(originalLogin.status, 200);
});

test('signup-login lifecycle: incorrect password returns 401 INVALID_CREDENTIALS', async () => {
  const user = {
    name: 'Cred User',
    email: 'cred.user@example.com',
    password: 'CorrectPassword123!',
  };
  await request(app).post('/api/auth/register').send(user);

  const wrongLogin = await request(app).post('/api/auth/login').send({
    email: user.email,
    password: 'WrongPassword123!',
  });
  assert.equal(wrongLogin.status, 401);
  assert.equal(wrongLogin.body.error.code, 'INVALID_CREDENTIALS');
});

test('signup-login lifecycle: missing or invalid signup fields rejected with 400 VALIDATION_ERROR', async () => {
  const missingName = await request(app).post('/api/auth/register').send({
    email: 'valid@example.com',
    password: 'ValidPassword123!',
  });
  assert.equal(missingName.status, 400);
  assert.equal(missingName.body.error.code, 'VALIDATION_ERROR');

  const invalidEmail = await request(app).post('/api/auth/register').send({
    name: 'Valid Name',
    email: 'invalid-email-string',
    password: 'ValidPassword123!',
  });
  assert.equal(invalidEmail.status, 400);
  assert.equal(invalidEmail.body.error.code, 'VALIDATION_ERROR');

  const shortPassword = await request(app).post('/api/auth/register').send({
    name: 'Valid Name',
    email: 'valid@example.com',
    password: 'short',
  });
  assert.equal(shortPassword.status, 400);
  assert.equal(shortPassword.body.error.code, 'VALIDATION_ERROR');
});
