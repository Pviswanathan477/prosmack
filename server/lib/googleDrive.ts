/**
 * Company Google Drive, used from the server only.
 *
 * An Admin/Developer connects ONE Google account once (the owner of the company folder,
 * or an account with Editor access to it). Its refresh token is stored encrypted in the
 * `settings` table; the access token never reaches a browser. Every upload, folder and
 * listing goes into the company root folder, whichever Google account (if any) the
 * employee uses on their device.
 *
 * Layout: <Root> / <Employee> / <DD-MM-YYYY> / <Project> / <file>
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { db } from './db.js';
import { HttpError } from './http.js';

/** The company "Prosmack Projects" folder. Override with DRIVE_ROOT_FOLDER_ID. */
export const DEFAULT_ROOT_FOLDER_ID = '1t2G_Tz5AV2nOzlz0T8MiED6SVwndhOMj';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

export const rootFolderId = () => (process.env.DRIVE_ROOT_FOLDER_ID || DEFAULT_ROOT_FOLDER_ID).trim();
export const rootFolderUrl = () => `https://drive.google.com/drive/folders/${rootFolderId()}`;
const clientId = () => process.env.GOOGLE_CLIENT_ID || process.env.VITE_GOOGLE_CLIENT_ID || '';
const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET || '';
export const driveOAuthConfigured = () => !!(clientId() && clientSecret());

// ── Encrypted refresh-token storage ───────────────────────────────────────────
function key() {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET is not set');
  return createHash('sha256').update(`prosmack-drive-token:${s}`).digest();
}
function encrypt(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function decrypt(b64: string) {
  const buf = Buffer.from(b64, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
}

interface StoredAuth { token: string; email: string | null; connectedAt: string; connectedBy: string }

async function loadAuth(): Promise<{ refreshToken: string; email: string | null; connectedAt: string | null } | null> {
  if (process.env.GOOGLE_DRIVE_REFRESH_TOKEN) return { refreshToken: process.env.GOOGLE_DRIVE_REFRESH_TOKEN, email: null, connectedAt: null };
  const [row] = await db()`select value from settings where key = 'drive_auth'`;
  const v = row?.value as StoredAuth | undefined;
  if (!v?.token) return null;
  try { return { refreshToken: decrypt(v.token), email: v.email, connectedAt: v.connectedAt }; }
  catch { return null; } // SESSION_SECRET changed → needs reconnecting
}

export async function saveAuth(refreshToken: string, email: string | null, userId: string) {
  const v: StoredAuth = { token: encrypt(refreshToken), email, connectedAt: new Date().toISOString(), connectedBy: userId };
  const sql = db();
  await sql`insert into settings (key, value, updated_by, updated_at) values ('drive_auth', ${sql.json(v as any)}, ${userId}, now())
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
  tokenCache = null; folderCache.clear(); verified.clear();
}

export async function clearAuth() {
  const a = await loadAuth().catch(() => null);
  if (a && !process.env.GOOGLE_DRIVE_REFRESH_TOKEN) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(a.refreshToken)}`, { method: 'POST' }).catch(() => {});
  }
  await db()`delete from settings where key = 'drive_auth'`;
  tokenCache = null; folderCache.clear(); verified.clear();
}

// ── OAuth (one-time connect by an Admin/Developer) ────────────────────────────
export function authUrl(redirectUri: string, state: string) {
  const p = new URLSearchParams({
    client_id: clientId(), redirect_uri: redirectUri, response_type: 'code', scope: DRIVE_SCOPE,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

export async function exchangeCode(code: string, redirectUri: string): Promise<{ refreshToken: string; accessToken: string }> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: clientId(), client_secret: clientSecret(), redirect_uri: redirectUri, grant_type: 'authorization_code' }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(400, j.error_description || j.error || 'Google sign-in failed');
  if (!j.refresh_token) throw new HttpError(400, 'Google did not return a long-lived token. Remove Prosmack from the account\'s third-party access and connect again.');
  return { refreshToken: j.refresh_token, accessToken: j.access_token };
}

let tokenCache: { token: string; exp: number } | null = null;

async function accessToken(): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const a = await loadAuth();
  if (!a) throw new HttpError(503, 'Company Google Drive is not connected yet. Ask an Admin to connect it.', 'DRIVE_NOT_CONNECTED');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: a.refreshToken, client_id: clientId(), client_secret: clientSecret(), grant_type: 'refresh_token' }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (j.error === 'invalid_grant') throw new HttpError(503, 'The company Google Drive connection has expired. Ask an Admin to reconnect it.', 'DRIVE_NOT_CONNECTED');
    throw new HttpError(502, `Google token error: ${j.error_description || j.error || res.status}`);
  }
  tokenCache = { token: j.access_token, exp: Date.now() + Number(j.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

export async function gfetch(url: string, init: RequestInit = {}, token?: string): Promise<Response> {
  const t = token ?? (await accessToken());
  const res = await fetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${t}` } });
  if (res.status === 401 && !token) tokenCache = null;
  if (!res.ok && res.status !== 308) {
    const j: any = await res.json().catch(() => ({}));
    const msg = j?.error?.message || `Drive error ${res.status}`;
    throw new HttpError(res.status === 404 ? 404 : 502, /storage quota/i.test(msg) ? 'The company Google Drive is full.' : msg);
  }
  return res;
}

// ── Status ────────────────────────────────────────────────────────────────────
export interface DriveStatus {
  oauthConfigured: boolean; connected: boolean; email: string | null; connectedAt: string | null;
  root: { id: string; name: string | null; url: string; canAdd: boolean | null }; error?: string;
}

export async function driveStatus(): Promise<DriveStatus> {
  const root = { id: rootFolderId(), name: null as string | null, url: rootFolderUrl(), canAdd: null as boolean | null };
  const a = await loadAuth().catch(() => null);
  const base = { oauthConfigured: driveOAuthConfigured(), connected: !!a, email: a?.email ?? null, connectedAt: a?.connectedAt ?? null, root };
  if (!a) return base;
  try {
    const f = await rootInfo();
    root.name = f.name; root.canAdd = f.canAdd;
    return base;
  } catch (e) { return { ...base, error: (e as Error).message }; }
}

export async function rootInfo(token?: string): Promise<{ name: string; canAdd: boolean }> {
  const f: any = await (await gfetch(`${API}/files/${encodeURIComponent(rootFolderId())}?fields=id,name,mimeType,capabilities(canAddChildren)&supportsAllDrives=true`, {}, token)).json();
  if (f.mimeType !== FOLDER_MIME) throw new HttpError(400, 'DRIVE_ROOT_FOLDER_ID is not a folder');
  return { name: f.name, canAdd: !!f.capabilities?.canAddChildren };
}

let rootNameCache: { name: string; at: number } | null = null;
async function companyRootName(): Promise<string> {
  if (rootNameCache && Date.now() - rootNameCache.at < 10 * 60_000) return rootNameCache.name;
  const name = (await rootInfo().catch(() => null))?.name ?? 'Prosmack Projects';
  rootNameCache = { name, at: Date.now() };
  return name;
}

export async function accountEmail(token: string): Promise<string | null> {
  const j: any = await (await gfetch(`${API}/about?fields=user(emailAddress)`, {}, token)).json().catch(() => ({}));
  return j?.user?.emailAddress ?? null;
}

// ── Folders ───────────────────────────────────────────────────────────────────
const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const folderCache = new Map<string, Promise<string>>();
export const safeName = (name: string) => name.replace(/[\/\\]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Untitled';

/** Find or create a sub-folder. Concurrent calls for the same folder share one request. */
export function ensureFolder(name: string, parentId: string): Promise<string> {
  const safe = safeName(name);
  const k = `${parentId}/${safe.toLowerCase()}`;
  let p = folderCache.get(k);
  if (!p) {
    p = (async () => {
      const search = new URLSearchParams({
        q: `name = '${q(safe)}' and '${q(parentId)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
        fields: 'files(id)', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', pageSize: '1',
      });
      const found: any = await (await gfetch(`${API}/files?${search}`)).json();
      if (found.files?.[0]) return found.files[0].id as string;
      const created: any = await (await gfetch(`${API}/files?fields=id&supportsAllDrives=true`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: safe, mimeType: FOLDER_MIME, parents: [parentId] }),
      })).json();
      verified.set(created.id, [parentId]);
      return created.id as string;
    })();
    p.catch(() => folderCache.delete(k));
    folderCache.set(k, p);
    setTimeout(() => folderCache.delete(k), 10 * 60_000).unref?.();
  }
  return p;
}

/** Parents of a file/folder (cached). */
const verified = new Map<string, string[]>();
async function parentsOf(id: string): Promise<string[]> {
  const c = verified.get(id);
  if (c) return c;
  const f: any = await (await gfetch(`${API}/files/${encodeURIComponent(id)}?fields=parents&supportsAllDrives=true`)).json();
  const parents = (f.parents ?? []) as string[];
  verified.set(id, parents);
  return parents;
}

/** True when `id` is `ancestorId` or sits somewhere below it. */
export async function isWithin(id: string, ancestorId: string, depth = 10): Promise<boolean> {
  if (id === ancestorId) return true;
  let level = [id];
  for (let i = 0; i < depth && level.length; i++) {
    const next: string[] = [];
    for (const x of level) {
      let ps: string[];
      try { ps = await parentsOf(x); } catch { ps = []; }
      if (ps.includes(ancestorId)) return true;
      next.push(...ps);
    }
    level = next;
  }
  return false;
}

/**
 * The employee's folder inside the company root. A stored folder id that is NOT inside the
 * company root (e.g. one made in an employee's personal Drive before) is replaced.
 */
export async function employeeFolder(user: { id: string; name: string; driveFolderId?: string | null }): Promise<string> {
  const root = rootFolderId();
  if (user.driveFolderId && user.driveFolderId !== root) {
    const ps = await parentsOf(user.driveFolderId).catch(() => [] as string[]);
    if (ps.includes(root)) return user.driveFolderId;
  }
  const id = await ensureFolder(user.name, root);
  await db()`update users set drive_folder_id = ${id}, updated_at = now() where id = ${user.id}`;
  return id;
}

/** <Root>/<Employee>/<DD-MM-YYYY>/<Project> → folder id and display path. */
export async function projectFolder(user: { id: string; name: string; driveFolderId?: string | null }, date: string, project: string) {
  const emp = await employeeFolder(user);
  const day = await ensureFolder(date, emp);
  const proj = await ensureFolder(project || 'General', day);
  const rootName = await companyRootName();
  return { folderId: proj, path: `${rootName}/${safeName(user.name)}/${safeName(date)}/${safeName(project || 'General')}` };
}

// ── Files ─────────────────────────────────────────────────────────────────────
export const FILE_FIELDS = 'id,name,mimeType,size,modifiedTime,webViewLink,iconLink,thumbnailLink';

/** Start a resumable upload. The returned URL accepts only this one file's bytes. */
export async function createUploadSession(o: { name: string; mimeType: string; size: number; parentId: string; origin?: string }): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': o.mimeType || 'application/octet-stream',
    'X-Upload-Content-Length': String(o.size),
  };
  if (o.origin) headers.Origin = o.origin; // lets the browser PUT the bytes straight to Google
  const res = await gfetch(`${UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=${FILE_FIELDS}`, {
    method: 'POST', headers, body: JSON.stringify({ name: o.name, parents: [o.parentId] }),
  });
  const loc = res.headers.get('location');
  if (!loc) throw new HttpError(502, 'Google Drive did not return an upload URL');
  return loc;
}

/** Forward one chunk of a resumable upload (fallback when the browser can't reach Google directly). */
export async function putChunk(uploadUrl: string, chunk: Buffer, start: number, total: number):
  Promise<{ done: true; file: any } | { done: false; next: number }> {
  const headers: Record<string, string> = chunk.length
    ? { 'Content-Range': `bytes ${start}-${start + chunk.length - 1}/${total}` }
    : { 'Content-Range': `bytes */${total}` };
  const res = await fetch(uploadUrl, { method: 'PUT', headers, body: chunk.length ? new Uint8Array(chunk) : undefined });
  if (res.status === 200 || res.status === 201) return { done: true, file: await res.json() };
  if (res.status === 308) {
    const range = res.headers.get('range');
    return { done: false, next: range ? Number(range.split('-')[1]) + 1 : 0 };
  }
  const t = await res.text().catch(() => '');
  throw new HttpError(502, `Drive upload failed (${res.status}) ${t.slice(0, 200)}`);
}

/** Server-side upload of bytes we already hold (approved work-report files). */
export async function uploadBuffer(o: { name: string; mimeType: string; data: Buffer; parentId: string }) {
  const url = await createUploadSession({ name: o.name, mimeType: o.mimeType, size: o.data.length, parentId: o.parentId });
  const r = await putChunk(url, o.data, 0, o.data.length);
  if (!r.done) throw new HttpError(502, 'Drive upload incomplete');
  return r.file as { id: string; name: string; mimeType: string; size?: string; webViewLink?: string };
}

export async function listChildren(folderId: string) {
  const out: any[] = [];
  let pageToken = '';
  do {
    const p = new URLSearchParams({
      q: `'${q(folderId)}' in parents and trashed = false`, orderBy: 'folder,name', pageSize: '200',
      fields: `nextPageToken,files(${FILE_FIELDS})`, supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
    });
    if (pageToken) p.set('pageToken', pageToken);
    const j: any = await (await gfetch(`${API}/files?${p}`)).json();
    out.push(...(j.files ?? []));
    pageToken = j.nextPageToken || '';
  } while (pageToken && out.length < 1000);
  return out;
}

export async function fileMeta(id: string) {
  return (await (await gfetch(`${API}/files/${encodeURIComponent(id)}?fields=${FILE_FIELDS},parents&supportsAllDrives=true`)).json()) as any;
}

export async function fileStream(id: string): Promise<Readable> {
  const res = await gfetch(`${API}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
  return Readable.fromWeb(res.body as any);
}

export const isFolderMime = (m: string) => m === FOLDER_MIME;
