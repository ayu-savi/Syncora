import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

function importEnvironment(overrides = {}) {
  const env = { ...process.env, DOTENV_CONFIG_PATH: 'nonexistent-env-file', ...overrides };
  delete env.JWT_ACCESS_SECRET;
  return spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "import('./src/config/env.js')"],
    { cwd: process.cwd(), encoding: 'utf8', env },
  );
}

test('requires the access-token secret outside the test environment', () => {
  const result = importEnvironment({ NODE_ENV: 'development' });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /JWT_ACCESS_SECRET/);
});

test('allows test configuration without a signing secret', () => {
  const result = importEnvironment({ NODE_ENV: 'test' });

  assert.equal(result.status, 0, result.stderr);
});
