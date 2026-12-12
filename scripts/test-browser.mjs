#!/usr/bin/env node

/**
 * Syncora Persistent Real-Browser Test Runner
 *
 * Checks health of background services (MongoDB via backend health, Frontend),
 * idempotently ensures dedicated test accounts exist,
 * and executes Playwright tests against Google Chrome on http://localhost:5173.
 */

import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const BACKEND_URL = process.env.SYNCORA_BACKEND_URL || 'http://localhost:5000';
const FRONTEND_URL = process.env.SYNCORA_FRONTEND_URL || 'http://localhost:5173';
const TEST_PASSWORD = process.env.SYNCORA_TEST_PASSWORD || 'DevTestingPassword2026!';

const ACCOUNTS = [
  { name: 'Syncora Test Owner', email: 'syncora.test.owner@example.com' },
  { name: 'Syncora Test Member', email: 'syncora.test.member@example.com' },
  { name: 'Syncora Test Outsider', email: 'syncora.test.outsider@example.com' },
];

async function checkServiceHealth() {
  console.log('[1/3] Checking development services health...');

  // Check Backend with retry
  let backendOk = false;
  let lastErr = null;
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/health`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) {
        const data = await res.json();
        if (data?.data?.database === 'connected') {
          backendOk = true;
          console.log(`  ✓ Backend healthy at ${BACKEND_URL} (database: connected)`);
          break;
        }
      }
      lastErr = new Error(`Status ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < 5) {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  if (!backendOk) {
    console.error(`  ✗ Backend is not healthy at ${BACKEND_URL}: ${lastErr?.message || 'unknown error'}`);
    console.error('    Please ensure MongoDB (port 27017) and Backend (port 5000) are running.');
    process.exit(1);
  }

  // Check Frontend
  try {
    const res = await fetch(FRONTEND_URL, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`Status ${res.status}`);
    console.log(`  ✓ Frontend healthy at ${FRONTEND_URL}`);
  } catch (err) {
    console.error(`  ✗ Frontend is not reachable at ${FRONTEND_URL}: ${err.message}`);
    console.error('    Please ensure Vite frontend dev server is running on port 5173.');
    process.exit(1);
  }
}

async function ensureAccount(account) {
  // Try login first
  const loginRes = await fetch(`${BACKEND_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: TEST_PASSWORD }),
  });

  if (loginRes.ok) {
    return { email: account.email, status: 'verified' };
  }

  // Register if not yet existing
  const regRes = await fetch(`${BACKEND_URL}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: account.name,
      email: account.email,
      password: TEST_PASSWORD,
    }),
  });

  if (regRes.ok) {
    return { email: account.email, status: 'registered' };
  }

  const errData = await regRes.json().catch(() => ({}));
  throw new Error(`Failed to ensure account ${account.email}: ${regRes.status} ${JSON.stringify(errData)}`);
}

async function ensureTestAccounts() {
  console.log('[2/3] Verifying dedicated test accounts...');
  for (const acct of ACCOUNTS) {
    const res = await ensureAccount(acct);
    console.log(`  ✓ ${res.email}: ${res.status}`);
  }
}

function runPlaywright() {
  console.log('[3/3] Running Playwright browser tests in Google Chrome...');
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === 'win32';
    const npmCmd = isWindows ? 'npm.cmd' : 'npm';

    const child = spawn(
      npmCmd,
      ['--prefix', 'frontend', 'run', 'test:browser'],
      {
        cwd: rootDir,
        stdio: 'inherit',
        shell: isWindows,
        env: {
          ...process.env,
          SYNCORA_FRONTEND_URL: FRONTEND_URL,
          SYNCORA_BACKEND_URL: BACKEND_URL,
          SYNCORA_TEST_PASSWORD: TEST_PASSWORD,
        },
      }
    );

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Playwright tests exited with code ${code}`));
    });
  });
}

async function main() {
  console.log('========================================================');
  console.log('       SYNCORA REAL-BROWSER PERSISTENT TEST RUNNER      ');
  console.log('========================================================\n');

  try {
    await checkServiceHealth();
    await ensureTestAccounts();
    await runPlaywright();
    console.log('\n========================================================');
    console.log('  ✓ ALL REAL-BROWSER TESTS COMPLETED SUCCESSFULLY       ');
    console.log('========================================================\n');
    process.exit(0);
  } catch (err) {
    console.error('\n========================================================');
    console.error(`  ✗ BROWSER TEST RUN FAILED: ${err.message}`);
    console.error('========================================================\n');
    process.exit(1);
  }
}

main();

