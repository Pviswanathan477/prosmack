import crypto from 'crypto';
import zlib from 'zlib';
import { setActiveSessionSecret } from './auth.js';
import { extractCrmSnapshot } from './persistence.js';
import {
  applyRestoredCrmState,
  getDbSavedAt,
  loadDb,
  setDbSaveListener,
} from './store.js';

/**
 * Durable workspace storage for serverless hosts (Vercel).
 *
 * Vercel functions only have a throw-away /tmp disk per instance, so every
 * refresh that lands on a new instance — and every new deployment/commit —
 * would otherwise start from the bundled seed database ("fresh app").
 *
 * When an Upstash Redis / Vercel KV database is connected (env vars
 * KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL +
 * UPSTASH_REDIS_REST_TOKEN), the CRM workspace is loaded from and saved to
 * Redis on every API request so all instances and deployments share it.
 */

const DATA_KEY = 'prosmack:crm:data';
const META_KEY = 'prosmack:crm:savedAt';
const SECRET_KEY = 'prosmack:session-secret';

interface RedisConfig {
  url: string;
  token: string;
}

function getRedisConfig(): RedisConfig | null {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  if (!url || !token) return null;
  return { url: url.replace(/\/+$/, ''), token };
}

export function isRemoteStoreEnabled(): boolean {
  return getRedisConfig() !== null;
}

async function redis<T = unknown>(command: (string | number)[]): Promise<T | null> {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  if (!res.ok) {
    throw new Error(`Redis ${command[0]} failed (${res.status})`);
  }
  const json = (await res.json()) as { result?: T; error?: string };
  if (json.error) throw new Error(json.error);
  return (json.result ?? null) as T | null;
}

async function redisTransaction(commands: (string | number)[][]): Promise<void> {
  const cfg = getRedisConfig();
  if (!cfg) return;
  const res = await fetch(`${cfg.url}/multi-exec`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands),
  });
  if (!res.ok) {
    throw new Error(`Redis transaction failed (${res.status})`);
  }
}

let secretReady = false;
let lastSeenRemoteSavedAt = 0;
let dirty = false;
let flushChain: Promise<void> = Promise.resolve();

setDbSaveListener(() => {
  if (isRemoteStoreEnabled()) dirty = true;
});

/**
 * Keeps one stable session-signing key for every instance and deployment,
 * so logins and checkpoints survive refreshes and new commits.
 */
async function ensureSharedSessionSecret(): Promise<void> {
  if (secretReady) return;
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    secretReady = true;
    return;
  }
  const candidate = crypto.randomBytes(32).toString('hex');
  await redis(['SET', SECRET_KEY, candidate, 'NX']);
  const stored = await redis<string>(['GET', SECRET_KEY]);
  if (typeof stored === 'string' && stored.length >= 32) {
    setActiveSessionSecret(stored);
  }
  secretReady = true;
}

/** Pulls the latest shared workspace into this instance when another instance changed it. */
async function pullLatest(): Promise<void> {
  const rawMeta = await redis<string>(['GET', META_KEY]);
  const remoteSavedAt = Number(rawMeta || 0);
  if (!Number.isFinite(remoteSavedAt) || remoteSavedAt <= 0) {
    // Nothing stored yet: push this instance's workspace on the next change.
    return;
  }
  if (remoteSavedAt <= lastSeenRemoteSavedAt) return;

  const encoded = await redis<string>(['GET', DATA_KEY]);
  if (typeof encoded !== 'string' || !encoded) return;
  const json = zlib.inflateSync(Buffer.from(encoded, 'base64')).toString('utf8');
  const parsed = JSON.parse(json) as { savedAt: number; state: Parameters<typeof applyRestoredCrmState>[0] };
  loadDb();
  applyRestoredCrmState(parsed.state, Math.max(remoteSavedAt, Number(parsed.savedAt) || 0), true, {
    silent: true,
  });
  lastSeenRemoteSavedAt = remoteSavedAt;
  dirty = false;
}

async function pushLatest(): Promise<void> {
  if (!dirty) return;
  dirty = false;
  const db = loadDb();
  const savedAt = Math.max(Date.now(), getDbSavedAt(), lastSeenRemoteSavedAt + 1);
  const payload = JSON.stringify({ savedAt, state: extractCrmSnapshot(db) });
  const encoded = zlib.deflateSync(Buffer.from(payload, 'utf8'), { level: 6 }).toString('base64');
  try {
    await redisTransaction([
      ['SET', DATA_KEY, encoded],
      ['SET', META_KEY, String(savedAt)],
    ]);
    lastSeenRemoteSavedAt = savedAt;
  } catch (err) {
    dirty = true;
    throw err;
  }
}

/** Call before handling an API request. */
export async function syncBeforeRequest(): Promise<void> {
  if (!isRemoteStoreEnabled()) return;
  await flushChain.catch(() => undefined);
  await ensureSharedSessionSecret();
  await pullLatest();
}

/** Call before the API response is sent, so the change is durable even if the instance freezes. */
export function flushAfterRequest(): Promise<void> {
  if (!isRemoteStoreEnabled() || !dirty) return Promise.resolve();
  flushChain = flushChain.catch(() => undefined).then(pushLatest);
  return flushChain;
}
