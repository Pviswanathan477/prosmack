import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type { RequestHandler } from 'express';
import { setActiveSessionSecret } from './auth.js';
import {
  getDbSavedAt, hydrateParsedDb, loadDb, workspaceTransaction,
  type ProsmackDatabase, type WorkspaceTransaction,
} from './store.js';

const DATA_KEY = 'prosmack:crm:data';
const META_KEY = 'prosmack:crm:savedAt';
const SECRET_KEY = 'prosmack:session-secret';

function getRedisConfig() {
  const url = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '').trim();
  const token = (process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return url && token ? { url: url.replace(/\/+$/, ''), token } : null;
}

export function isRemoteStoreEnabled(): boolean {
  return getRedisConfig() !== null;
}

async function redis(command: (string | number)[]): Promise<unknown> {
  const cfg = getRedisConfig();
  if (!cfg) throw new Error('Redis is not configured');
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Redis ${command[0]} failed (${res.status})`);
  const json = await res.json() as { result?: unknown; error?: string };
  if (json.error || !('result' in json)) throw new Error(`Redis rejected ${command[0]}`);
  return json.result;
}

let secretReady = false;
async function ensureSharedSessionSecret(): Promise<void> {
  if (secretReady || (process.env.SESSION_SECRET?.trim().length ?? 0) >= 16) return;
  await redis(['SET', SECRET_KEY, crypto.randomBytes(32).toString('hex'), 'NX']);
  const stored = await redis(['GET', SECRET_KEY]);
  if (typeof stored !== 'string' || stored.length < 32) throw new Error('Missing shared session key');
  setActiveSessionSecret(stored);
  secretReady = true;
}

async function openWorkspace(): Promise<WorkspaceTransaction> {
  await ensureSharedSessionSecret();
  const pair = await redis(['MGET', META_KEY, DATA_KEY]);
  if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Invalid Redis response');
  const [meta, encoded] = pair;
  if (meta === null && encoded === null) {
    return { db: structuredClone(loadDb()), version: 0, crmSavedAt: getDbSavedAt(), dirty: false, afterCommit: [] };
  }
  const version = Number(meta);
  if (!Number.isSafeInteger(version) || version <= 0 || typeof encoded !== 'string') {
    throw new Error('Incomplete stored workspace');
  }
  const snapshot = JSON.parse(zlib.inflateSync(Buffer.from(encoded, 'base64')).toString('utf8'));
  if (snapshot.savedAt !== version || !Array.isArray(snapshot.state?.tasks) || !Array.isArray(snapshot.state?.users)) {
    throw new Error('Invalid stored workspace');
  }
  // Older snapshots contain only CRM collections. Keep bundled newsroom data
  // for those installations until their first successful write in the new format.
  const state: ProsmackDatabase = snapshot.state;
  const db = hydrateParsedDb({
    ...state,
    newsArticles: state.newsArticles ?? structuredClone(loadDb().newsArticles),
    dailyBriefings: state.dailyBriefings ?? structuredClone(loadDb().dailyBriefings),
  });
  return { db, version, crmSavedAt: snapshot.crmSavedAt ?? version, dirty: false, afterCommit: [] };
}

// Compare and publish both keys in a single Redis operation. A stale writer
// can never replace an assignment already acknowledged by another instance.
const COMMIT = `
  local current = redis.call('GET', KEYS[1]) or '0'
  if current ~= ARGV[1] then return 0 end
  redis.call('MSET', KEYS[1], ARGV[2], KEYS[2], ARGV[3])
  return 1
`;
class WorkspaceConflict extends Error {}

export async function commitWorkspace(): Promise<void> {
  const tx = workspaceTransaction.getStore();
  if (!tx?.dirty) return;
  const version = Math.max(Date.now(), tx.version + 1, tx.crmSavedAt);
  const payload = JSON.stringify({ savedAt: version, crmSavedAt: tx.crmSavedAt, state: tx.db });
  const encoded = zlib.deflateSync(payload).toString('base64');
  const result = await redis(['EVAL', COMMIT, 2, META_KEY, DATA_KEY, tx.version, version, encoded]);
  if (result === 0) throw new WorkspaceConflict();
  if (result !== 1) throw new Error('Redis did not confirm the save');
  tx.version = version;
  tx.dirty = false;
  for (const notify of tx.afterCommit.splice(0)) notify();
}

export function afterWorkspaceCommit(callback: () => void): void {
  const tx = workspaceTransaction.getStore();
  if (tx) tx.afterCommit.push(callback);
  else callback();
}

export const sharedWorkspace: RequestHandler = async (req, res, next) => {
  if (!isRemoteStoreEnabled()) {
    if (process.env.VERCEL && req.path !== '/auth/status') {
      res.status(503).json({ error: 'Workspace storage is not connected. Connect Upstash Redis to this Vercel environment and redeploy to resume work.' });
      return;
    }
    next();
    return;
  }
  try {
    const tx = await openWorkspace();
    workspaceTransaction.run(tx, () => {
      const send = res.send.bind(res);
      res.send = (body) => {
        res.send = send;
        if (!tx.dirty || res.statusCode >= 400) return send(body);
        void commitWorkspace().then(() => send(body)).catch((err) => {
          console.error('Workspace commit failed:', err);
          res.removeHeader('Set-Cookie');
          res.removeHeader('Content-Disposition');
          const conflict = err instanceof WorkspaceConflict;
          res.status(conflict ? 409 : 503).json({
            error: conflict ? 'The workspace changed during this save. Refresh and try again.'
              : 'Could not confirm your changes were saved. Refresh to check before retrying.',
          });
        });
        return res;
      };
      next();
    });
  } catch (err) {
    console.error('Workspace load failed:', err);
    res.status(503).json({ error: 'Workspace storage is unavailable. Please try again shortly.' });
  }
};

export async function runWorkspaceJob(job: () => void | Promise<void>): Promise<void> {
  if (!isRemoteStoreEnabled()) return job();
  await workspaceTransaction.run(await openWorkspace(), async () => {
    await job();
    await commitWorkspace();
  });
}
