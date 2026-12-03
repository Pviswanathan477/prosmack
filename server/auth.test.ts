import test from 'node:test';
import assert from 'node:assert/strict';
import { UserRole } from '../src/types';
import {
  resolveSessionSecret,
  signSessionToken,
  verifySessionToken,
} from './auth';

test('resolveSessionSecret prefers explicit SESSION_SECRET and stays stable across serverless cold starts', () => {
  const explicit = resolveSessionSecret({
    SESSION_SECRET: 'super-long-production-session-secret-key',
    GEMINI_API_KEY: 'test-gemini-key',
  });
  assert.equal(explicit, 'super-long-production-session-secret-key');

  // When SESSION_SECRET is unset, private server env secrets derive a deterministic key across containers
  const derivedA = resolveSessionSecret({ GEMINI_API_KEY: 'private-server-key-123' });
  const derivedB = resolveSessionSecret({ GEMINI_API_KEY: 'private-server-key-123' });
  assert.equal(derivedA, derivedB);
  assert.equal(derivedA.length, 64);

  // On Vercel without custom env vars, concurrent Lambda instances still share the same deployment key
  const vercelA = resolveSessionSecret({
    VERCEL: '1',
    VERCEL_PROJECT_ID: 'prj_abc123',
    VERCEL_DEPLOYMENT_ID: 'dpl_xyz789',
  });
  // A new deployment (new commit) must keep the same key so users stay signed in
  const vercelB = resolveSessionSecret({
    VERCEL: '1',
    VERCEL_PROJECT_ID: 'prj_abc123',
    VERCEL_DEPLOYMENT_ID: 'dpl_new_commit_456',
  });
  assert.equal(vercelA, vercelB);
  assert.equal(vercelA.length, 64);

  // When no server secrets or Vercel runtime IDs exist, ephemeral random 256-bit fallback is unique per boot
  const randomA = resolveSessionSecret({});
  const randomB = resolveSessionSecret({});
  assert.equal(randomA.length, 64);
  assert.notEqual(randomA, randomB);
});

test('signSessionToken and verifySessionToken validate authentic tokens and reject tampered tokens', () => {
  const secret = resolveSessionSecret({ GEMINI_API_KEY: 'unit-test-secret' });
  const token = signSessionToken(
    {
      userId: 'adm-1',
      email: 'admin@prosmack',
      name: 'Prosmack Admin',
      role: UserRole.ADMIN,
    },
    secret
  );

  const verified = verifySessionToken(token, secret);
  assert.ok(verified);
  assert.equal(verified?.userId, 'adm-1');
  assert.equal(verified?.role, UserRole.ADMIN);

  // Tampered signature must fail
  assert.equal(verifySessionToken(`${token}x`, secret), null);
  // Different signing key must fail
  assert.equal(verifySessionToken(token, 'other-secret-key'), null);
});
