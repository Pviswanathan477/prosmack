import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ROLE_CONTROLS, TaskStatus, UserRole } from '../src/types';
import {
  buildClearDriveSessionCookie,
  buildClearSessionCookie,
  buildDriveSessionCookie,
  buildSessionCookie,
  DRIVE_SESSION_COOKIE_NAME,
  parseCookieHeader,
  sealDriveTokenPayload,
  sealWorkspaceCheckpoint,
  SESSION_COOKIE_NAME,
  unsealDriveTokenPayload,
  unsealWorkspaceCheckpoint,
} from './persistence';
import type { ProsmackDatabase } from './store';

function makeSampleDb(): ProsmackDatabase {
  return {
    workspaceInitialized: true,
    roleControls: {
      admin: { ...DEFAULT_ROLE_CONTROLS.admin },
      employee: { ...DEFAULT_ROLE_CONTROLS.employee },
    },
    users: [
      {
        id: 'dev-1',
        name: 'Master Developer',
        email: 'dev@prosmack',
        role: UserRole.DEVELOPER,
        department: 'Engineering',
        designation: 'Lead',
        active: true,
        createdAt: '2026-12-01T00:00:00.000Z',
        passwordHash: 'salt123:hashedsecret456',
      },
      {
        id: 'emp-99',
        name: 'Arun',
        email: 'arun@prosmack',
        role: UserRole.EMPLOYEE,
        department: 'Design',
        designation: 'Designer',
        active: true,
        createdAt: '2026-12-02T00:00:00.000Z',
        passwordHash: 'salt999:newpasswordhash999',
      },
    ],
    tasks: [
      {
        id: 'tsk-1',
        title: 'Launch Brand Kit',
        description: 'Deliver final assets',
        clientOrProject: 'Acme',
        priority: 'high',
        assignedToId: 'emp-99',
        assignedToName: 'Arun',
        assignedById: 'dev-1',
        assignedByName: 'Master Developer',
        assignedAt: '2026-12-02T01:00:00.000Z',
        dueDate: '2026-12-05',
        progressPercent: 40,
        status: TaskStatus.IN_PROGRESS,
        attachments: [],
        history: [],
      },
    ],
    attendanceLogs: [],
    dailyReports: [],
    notifications: [],
    auditLogs: [],
    newsArticles: [],
    keywordAlerts: [],
    researchFolders: [],
    savedArticles: [],
    dailyBriefings: [],
    workSchedules: [],
  };
}

test('sealWorkspaceCheckpoint encrypts CRM state and rejects tampered envelopes or wrong keys', () => {
  const db = makeSampleDb();
  const savedAt = 1796215000000;
  const secret = 'test-deployment-signing-secret-123456';

  const sealed = sealWorkspaceCheckpoint(db, savedAt, secret);
  assert.ok(sealed.startsWith('v1.'));
  // Plaintext password hashes & emails must NOT appear in the encrypted blob
  assert.equal(sealed.includes('newpasswordhash999'), false);
  assert.equal(sealed.includes('arun@prosmack'), false);

  const restored = unsealWorkspaceCheckpoint(sealed, secret);
  assert.ok(restored);
  assert.equal(restored?.savedAt, savedAt);
  assert.equal(restored?.state.users.length, 2);
  assert.equal(restored?.state.users[1].passwordHash, 'salt999:newpasswordhash999');
  assert.equal(restored?.state.tasks[0].title, 'Launch Brand Kit');

  // Tampering a single character fails GCM authentication
  const tampered = `${sealed.slice(0, -1)}${sealed.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(unsealWorkspaceCheckpoint(tampered, secret), null);

  // Wrong secret key fails decryption
  assert.equal(unsealWorkspaceCheckpoint(sealed, 'different-secret-key-999999'), null);
});

test('HttpOnly session cookie builders and parser handle cookies safely', () => {
  const httpsCookie = buildSessionCookie('abc.def', true);
  assert.match(httpsCookie, /prosmack_session=abc\.def/);
  assert.match(httpsCookie, /HttpOnly/);
  assert.match(httpsCookie, /SameSite=None/);
  assert.match(httpsCookie, /Secure/);
  assert.match(httpsCookie, /Partitioned/);

  const httpCookie = buildSessionCookie('abc.def', false);
  assert.match(httpCookie, /SameSite=Lax/);
  assert.doesNotMatch(httpCookie, /Secure/);

  const cleared = buildClearSessionCookie(false);
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /SameSite=Lax/);
  assert.doesNotMatch(cleared, /Secure/);

  const parsed = parseCookieHeader(`theme=light; ${SESSION_COOKIE_NAME}=tok%2E123; other=1`);
  assert.equal(parsed[SESSION_COOKIE_NAME], 'tok.123');
});

test('sealDriveTokenPayload encrypts Google Drive OAuth token, validates expiry, and builds Partitioned cookies', () => {
  const secret = 'test-drive-cookie-secret-987654';
  const futureExpiry = Date.now() + 3000_000;
  const sealed = sealDriveTokenPayload(
    {
      userId: 'emp-99',
      accessToken: 'ya29.sample-drive-token-xyz',
      email: 'arun@gmail.com',
      displayName: 'Arun',
      expiresAt: futureExpiry,
    },
    secret
  );

  assert.ok(sealed.startsWith('d1.'));
  assert.equal(sealed.includes('ya29.sample-drive-token-xyz'), false);

  const restored = unsealDriveTokenPayload(sealed, secret);
  assert.ok(restored);
  assert.equal(restored?.userId, 'emp-99');
  assert.equal(restored?.accessToken, 'ya29.sample-drive-token-xyz');
  assert.equal(restored?.email, 'arun@gmail.com');

  const expiredSealed = sealDriveTokenPayload(
    {
      userId: 'emp-99',
      accessToken: 'ya29.expired-token',
      expiresAt: Date.now() - 5000,
    },
    secret
  );
  assert.equal(unsealDriveTokenPayload(expiredSealed, secret), null);
  assert.equal(unsealDriveTokenPayload(sealed, 'wrong-secret'), null);

  const driveCookie = buildDriveSessionCookie(sealed, true, 3300);
  assert.match(driveCookie, new RegExp(`^${DRIVE_SESSION_COOKIE_NAME}=`));
  assert.match(driveCookie, /HttpOnly/);
  assert.match(driveCookie, /SameSite=None/);
  assert.match(driveCookie, /Secure/);
  assert.match(driveCookie, /Partitioned/);

  const clearedDrive = buildClearDriveSessionCookie(true);
  assert.match(clearedDrive, /Max-Age=0/);
  assert.match(clearedDrive, /Partitioned/);
});
