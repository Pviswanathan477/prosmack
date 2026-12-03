import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { UserRole } from '../src/types.js';

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const LOCAL_SECRET_FILE = path.resolve(process.cwd(), 'data', '.prosmack-session.key');

/**
 * Vercel IDs that stay the same across deployments. Per-deployment values
 * (VERCEL_DEPLOYMENT_ID, VERCEL_GIT_COMMIT_SHA) must NOT be used: they change
 * on every commit, which used to invalidate every login and saved workspace.
 */
function stableVercelIds(env: Record<string, string | undefined>): string[] {
  return [
    env.VERCEL_ORG_ID,
    env.VERCEL_PROJECT_ID,
    env.VERCEL_GIT_REPO_ID,
    env.VERCEL_GIT_REPO_OWNER,
    env.VERCEL_GIT_REPO_SLUG,
    env.VERCEL_PROJECT_PRODUCTION_URL,
  ]
    .map((v) => v?.trim())
    .filter((v): v is string => Boolean(v && v.length > 0));
}

function hasDeterministicSecretEnv(env: Record<string, string | undefined>): boolean {
  const keys = [
    env.SESSION_SECRET,
    env.GEMINI_API_KEY,
    env.OPENAI_API_KEY,
    env.PROSMACK_DEVELOPER_PASSCODE,
    env.PROSMACK_ADMIN_PASSCODE,
    env.PROSMACK_EMPLOYEE_PASSCODE,
  ];
  if (keys.some((v) => typeof v === 'string' && v.trim().length > 0)) {
    return true;
  }
  if (env.VERCEL) {
    const vercelIds = stableVercelIds(env);
    return vercelIds.some((v) => typeof v === 'string' && v.trim().length > 0);
  }
  return false;
}

/**
 * Resolves the HMAC session signing key from server-side environment variables.
 * 1. Explicit SESSION_SECRET env var (highest priority).
 * 2. Deterministic HMAC derivation from existing private server-side env secrets.
 * 3. On Vercel serverless (when no custom env secrets are configured yet), binds
 *    to Vercel's server-side runtime IDs so concurrent containers share one key.
 * 4. Ephemeral in-memory random 256-bit key fallback locally.
 */
export function resolveSessionSecret(
  env: Record<string, string | undefined> = process.env
): string {
  const explicit = env.SESSION_SECRET?.trim();
  if (explicit && explicit.length >= 16) {
    return explicit;
  }

  const privateServerSecrets = [
    env.SESSION_SECRET?.trim(),
    env.GEMINI_API_KEY?.trim(),
    env.OPENAI_API_KEY?.trim(),
    env.PROSMACK_DEVELOPER_PASSCODE?.trim(),
    env.PROSMACK_ADMIN_PASSCODE?.trim(),
    env.PROSMACK_EMPLOYEE_PASSCODE?.trim(),
  ].filter((v): v is string => Boolean(v && v.length > 0));

  if (privateServerSecrets.length > 0) {
    return crypto
      .createHmac('sha256', 'prosmack-session-key-derivation-v1')
      .update(privateServerSecrets.join('|'))
      .digest('hex');
  }

  const vercelRuntimeIds = stableVercelIds(env);

  if (env.VERCEL && vercelRuntimeIds.length > 0) {
    return crypto
      .createHmac('sha256', 'prosmack-vercel-runtime-session-v1')
      .update(vercelRuntimeIds.join('|'))
      .digest('hex');
  }

  return crypto.randomBytes(32).toString('hex');
}

// Lazily cached after dotenv/config has loaded so ESM import order never causes a mismatch
let cachedSessionSecret: string | null = null;

/** Overrides the signing key with a shared key loaded from durable storage. */
export function setActiveSessionSecret(secret: string): void {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) return;
  if (typeof secret === 'string' && secret.length >= 32) {
    cachedSessionSecret = secret;
  }
}
export function getActiveSessionSecret(): string {
  if (cachedSessionSecret) return cachedSessionSecret;

  if (hasDeterministicSecretEnv(process.env)) {
    cachedSessionSecret = resolveSessionSecret(process.env);
    return cachedSessionSecret;
  }

  // Persist a stable local installation key so sessions & checkpoints survive dev restarts
  if (!process.env.VERCEL) {
    try {
      if (fs.existsSync(LOCAL_SECRET_FILE)) {
        const stored = fs.readFileSync(LOCAL_SECRET_FILE, 'utf8').trim();
        if (stored.length >= 32) {
          cachedSessionSecret = stored;
          return cachedSessionSecret;
        }
      }
      const generated = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(path.dirname(LOCAL_SECRET_FILE), { recursive: true });
      fs.writeFileSync(LOCAL_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
      cachedSessionSecret = generated;
      return cachedSessionSecret;
    } catch {
      // Fall back to in-memory secret if filesystem is read-only
    }
  }

  cachedSessionSecret = resolveSessionSecret(process.env);
  return cachedSessionSecret;
}

export interface SessionPayload {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
  exp: number;
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  if (typeof plain !== 'string' || typeof storedHash !== 'string' || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 64);
    const storedBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

export function getEnvPasscodeForRole(role: UserRole): string | undefined {
  const raw =
    role === UserRole.DEVELOPER
      ? process.env.PROSMACK_DEVELOPER_PASSCODE
      : role === UserRole.ADMIN
        ? process.env.PROSMACK_ADMIN_PASSCODE
        : process.env.PROSMACK_EMPLOYEE_PASSCODE;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

export function verifyConstantTimeSecret(candidate: string, expected: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(
  payload: Omit<SessionPayload, 'exp'>,
  secret?: string
): string {
  const signingKey = secret || getActiveSessionSecret();
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = crypto.createHmac('sha256', signingKey).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(
  token: string | undefined,
  secret?: string
): SessionPayload | null {
  if (!token) return null;
  const signingKey = secret || getActiveSessionSecret();
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', signingKey).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}
