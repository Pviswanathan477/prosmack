import crypto from 'crypto';
import zlib from 'zlib';
import { getActiveSessionSecret } from './auth.js';
import { ProsmackDatabase } from './store.js';

export const SESSION_COOKIE_NAME = 'prosmack_session';
export const DRIVE_SESSION_COOKIE_NAME = 'prosmack_drive_session';
const CHECKPOINT_VERSION = 'v1';
const DRIVE_TOKEN_VERSION = 'd1';
const MAX_CHECKPOINT_CHARS = 2 * 1024 * 1024; // 2 MB cap on incoming envelope
const MAX_INFLATED_BYTES = 5 * 1024 * 1024; // 5 MB cap against decompression bombs

export interface SealedDriveSessionPayload {
  userId: string;
  accessToken: string;
  email?: string;
  displayName?: string;
  expiresAt: number;
}

export type PersistedCrmSnapshot = Pick<
  ProsmackDatabase,
  | 'workspaceInitialized'
  | 'roleControls'
  | 'users'
  | 'tasks'
  | 'attendanceLogs'
  | 'dailyReports'
  | 'notifications'
  | 'auditLogs'
  | 'keywordAlerts'
  | 'researchFolders'
  | 'savedArticles'
  | 'workSchedules'
>;

export interface UnsealedCheckpoint {
  savedAt: number;
  state: PersistedCrmSnapshot;
}

function deriveEncryptionKey(secret?: string): Buffer {
  const base = secret || getActiveSessionSecret();
  return crypto
    .createHmac('sha256', 'prosmack-checkpoint-aes256gcm-v1')
    .update(base)
    .digest();
}

function deriveDriveEncryptionKey(secret?: string): Buffer {
  const base = secret || getActiveSessionSecret();
  return crypto
    .createHmac('sha256', 'prosmack-drive-token-aes256gcm-v1')
    .update(base)
    .digest();
}

export function sealDriveTokenPayload(
  payload: SealedDriveSessionPayload,
  secret?: string
): string {
  const key = deriveDriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const cleanPayload: SealedDriveSessionPayload = {
    userId: String(payload.userId),
    accessToken: String(payload.accessToken),
    ...(payload.email ? { email: String(payload.email).slice(0, 180) } : {}),
    ...(payload.displayName ? { displayName: String(payload.displayName).slice(0, 120) } : {}),
    expiresAt: Number(payload.expiresAt),
  };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(Buffer.from(JSON.stringify(cleanPayload), 'utf8')),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${DRIVE_TOKEN_VERSION}.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealDriveTokenPayload(
  sealed: unknown,
  secret?: string
): SealedDriveSessionPayload | null {
  if (typeof sealed !== 'string' || sealed.length < 32 || sealed.length > 8192) {
    return null;
  }
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== DRIVE_TOKEN_VERSION) {
    return null;
  }
  try {
    const key = deriveDriveEncryptionKey(secret);
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(plaintext.toString('utf8')) as Partial<SealedDriveSessionPayload>;
    if (
      typeof parsed.userId !== 'string' ||
      !parsed.userId ||
      typeof parsed.accessToken !== 'string' ||
      !parsed.accessToken ||
      typeof parsed.expiresAt !== 'number' ||
      !Number.isFinite(parsed.expiresAt) ||
      parsed.expiresAt <= Date.now()
    ) {
      return null;
    }
    return {
      userId: parsed.userId,
      accessToken: parsed.accessToken,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      displayName: typeof parsed.displayName === 'string' ? parsed.displayName : undefined,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

export function extractCrmSnapshot(db: ProsmackDatabase): PersistedCrmSnapshot {
  return {
    workspaceInitialized: Boolean(db.workspaceInitialized),
    roleControls: db.roleControls,
    users: db.users,
    tasks: db.tasks,
    attendanceLogs: db.attendanceLogs,
    dailyReports: db.dailyReports,
    notifications: db.notifications.slice(0, 200),
    auditLogs: db.auditLogs.slice(0, 250),
    keywordAlerts: db.keywordAlerts,
    researchFolders: db.researchFolders,
    savedArticles: db.savedArticles.slice(0, 100),
    workSchedules: db.workSchedules,
  };
}

/**
 * Encrypts & authenticates the CRM state with AES-256-GCM so browsers can
 * hold an opaque serverless continuity checkpoint without ever being able
 * to read password hashes or forge/tamper with workspace state.
 */
export function sealWorkspaceCheckpoint(
  db: ProsmackDatabase,
  savedAt: number,
  secret?: string
): string {
  const key = deriveEncryptionKey(secret);
  const iv = crypto.randomBytes(12);
  const payload = JSON.stringify({
    savedAt,
    state: extractCrmSnapshot(db),
  });
  const compressed = zlib.deflateSync(Buffer.from(payload, 'utf8'), { level: 6 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${CHECKPOINT_VERSION}.${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealWorkspaceCheckpoint(
  sealed: unknown,
  secret?: string
): UnsealedCheckpoint | null {
  if (typeof sealed !== 'string' || sealed.length < 32 || sealed.length > MAX_CHECKPOINT_CHARS) {
    return null;
  }
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== CHECKPOINT_VERSION) {
    return null;
  }
  try {
    const key = deriveEncryptionKey(secret);
    const iv = Buffer.from(parts[1], 'base64url');
    const authTag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const compressed = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const inflated = zlib.inflateSync(compressed, { maxOutputLength: MAX_INFLATED_BYTES });
    const parsed = JSON.parse(inflated.toString('utf8')) as Partial<UnsealedCheckpoint>;
    if (
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      parsed.savedAt <= 0 ||
      !parsed.state ||
      !Array.isArray(parsed.state.users) ||
      !Array.isArray(parsed.state.tasks)
    ) {
      return null;
    }
    return {
      savedAt: parsed.savedAt,
      state: parsed.state,
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function buildSessionCookie(token: string, isHttps: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'Path=/',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=43200',
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function buildClearSessionCookie(isHttps: boolean): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function buildDriveSessionCookie(
  sealed: string,
  isHttps: boolean,
  maxAgeSeconds = 3300
): string {
  const clampedMaxAge = Math.max(60, Math.min(3600, Math.round(maxAgeSeconds)));
  const parts = [
    `${DRIVE_SESSION_COOKIE_NAME}=${encodeURIComponent(sealed)}`,
    'HttpOnly',
    'Path=/',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    `Max-Age=${clampedMaxAge}`,
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}

export function buildClearDriveSessionCookie(isHttps: boolean): string {
  const parts = [
    `${DRIVE_SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}
