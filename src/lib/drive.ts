/**
 * Client-side Google Drive integration (Google Identity Services token model).
 * - Popup sign-in on desktop, automatic full-page redirect fallback on mobile / blocked popups.
 * - Detects in-app WebViews (WhatsApp, Instagram, Facebook…) where Google blocks OAuth.
 * - Organises uploads as: <Root> / <Employee> / <DD-MM-YYYY> / <Project> / <file>
 * The access token lives only in sessionStorage of this tab and is never sent to our API.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const ROOT_ID_ENV = (import.meta.env.VITE_DRIVE_ROOT_FOLDER_ID as string | undefined) || '';
const ROOT_NAME = 'Prosmack Projects';
const TOKEN_KEY = 'psk_drive_token';
const STATE_KEY = 'psk_drive_state';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

declare global {
  interface Window { google?: any }
}

export const driveConfigured = () => !!CLIENT_ID;

export function isInAppBrowser(ua = navigator.userAgent): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Snapchat|Twitter|LinkedInApp|MicroMessenger|; wv\)/i.test(ua);
}
export function isMobile(ua = navigator.userAgent): boolean {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
}

interface StoredToken { accessToken: string; expiresAt: number; email?: string }

function readToken(): StoredToken | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null') as StoredToken | null;
    return t && t.expiresAt > Date.now() + 30_000 ? t : null;
  } catch { return null; }
}
function saveToken(accessToken: string, expiresInSec: number) {
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ accessToken, expiresAt: Date.now() + expiresInSec * 1000 }));
  window.dispatchEvent(new Event('prosmack:drive'));
}
export function driveToken(): string | null { return readToken()?.accessToken ?? null; }
export function isDriveConnected(): boolean { return !!readToken(); }
export function disconnectDrive() {
  const t = readToken();
  if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t.accessToken, () => {});
  sessionStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem('psk_drive_root');
  window.dispatchEvent(new Event('prosmack:drive'));
}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true; s.defer = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('Could not load Google Sign-In')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

function redirectUri() { return `${window.location.origin}/drive-callback`; }

/** Full-page OAuth redirect (implicit token flow) — reliable on mobile Safari/Chrome. */
export function connectDriveRedirect() {
  if (!CLIENT_ID) throw new Error('Google Drive is not configured (VITE_GOOGLE_CLIENT_ID).');
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  sessionStorage.setItem(STATE_KEY, JSON.stringify({ state, returnTo: window.location.pathname + window.location.search }));
  const p = new URLSearchParams({
    client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token', scope: DRIVE_SCOPE,
    include_granted_scopes: 'true', prompt: 'consent', state,
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${p}`);
}

/** Handles /drive-callback#access_token=… ; returns the path to navigate back to (or null). */
export function handleDriveRedirect(): string | null {
  if (window.location.pathname !== '/drive-callback') return null;
  const h = new URLSearchParams(window.location.hash.slice(1));
  let saved: { state: string; returnTo: string } | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(STATE_KEY) || 'null'); } catch { /* ignore */ }
  sessionStorage.removeItem(STATE_KEY);
  const token = h.get('access_token');
  if (token && saved && h.get('state') === saved.state) saveToken(token, Number(h.get('expires_in') || 3600));
  history.replaceState(null, '', saved?.returnTo || '/crm/files');
  return saved?.returnTo || '/crm/files';
}

/** Popup sign-in with automatic redirect fallback. */
export async function connectDrive(): Promise<void> {
  if (!CLIENT_ID) throw new Error('Google Drive is not configured. Ask the developer to set VITE_GOOGLE_CLIENT_ID.');
  if (isInAppBrowser()) throw new Error('Google sign-in is blocked inside in-app browsers. Open Prosmack in Chrome or Safari.');
  if (isMobile()) { connectDriveRedirect(); return new Promise(() => {}); }
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: DRIVE_SCOPE,
      callback: (resp: any) => {
        if (resp.error) return reject(new Error(resp.error_description || resp.error));
        saveToken(resp.access_token, Number(resp.expires_in || 3600));
        resolve();
      },
      error_callback: (err: any) => {
        // Popup blocked or closed → fall back to full-page redirect.
        if (err?.type === 'popup_failed_to_open') { connectDriveRedirect(); return; }
        reject(new Error(err?.type === 'popup_closed' ? 'Google sign-in was closed' : 'Google sign-in failed'));
      },
    });
    client.requestAccessToken({ prompt: '' });
  });
}

// ── Drive REST helpers ──────────────────────────────────────
async function dfetch(url: string, init: RequestInit = {}): Promise<Response> {
  const t = driveToken();
  if (!t) throw new Error('Google Drive is not connected');
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${t}` } });
  if (res.status === 401) { sessionStorage.removeItem(TOKEN_KEY); window.dispatchEvent(new Event('prosmack:drive')); throw new Error('Google session expired — reconnect Drive'); }
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j?.error?.message || `Drive error ${res.status}`);
  }
  return res;
}

const q = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const API = 'https://www.googleapis.com/drive/v3';

export interface DriveItem { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; webViewLink?: string; iconLink?: string; thumbnailLink?: string }

export async function ensureFolder(name: string, parentId: string): Promise<string> {
  const safe = name.replace(/[\/\\]/g, '-').trim().slice(0, 120) || 'Untitled';
  const search = new URLSearchParams({
    q: `name = '${q(safe)}' and '${q(parentId)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id,name)', spaces: 'drive', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  });
  const found = await (await dfetch(`${API}/files?${search}`)).json();
  if (found.files?.[0]) return found.files[0].id;
  const created = await (await dfetch(`${API}/files?fields=id&supportsAllDrives=true`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: safe, mimeType: FOLDER_MIME, parents: [parentId] }),
  })).json();
  return created.id;
}

export async function rootFolderId(): Promise<string> {
  if (ROOT_ID_ENV) return ROOT_ID_ENV;
  const cached = sessionStorage.getItem('psk_drive_root');
  if (cached) return cached;
  const id = await ensureFolder(ROOT_NAME, 'root');
  sessionStorage.setItem('psk_drive_root', id);
  return id;
}

export async function ensureEmployeeFolder(employeeName: string): Promise<string> {
  return ensureFolder(employeeName, await rootFolderId());
}

export function todayDDMMYYYY(d = new Date()): string {
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

/** Upload into <Root>/<Employee>/<DD-MM-YYYY>/<Project>/ with progress (resumable upload). */
export async function uploadTaskFile(
  file: File,
  opts: { employeeName: string; employeeFolderId?: string | null; projectName: string; onProgress?: (pct: number) => void; date?: string },
): Promise<DriveItem & { path: string }> {
  const empFolder = opts.employeeFolderId || (await ensureEmployeeFolder(opts.employeeName));
  const date = opts.date || todayDDMMYYYY(); // DD-MM-YYYY folder
  const dateFolder = await ensureFolder(date, empFolder);
  const project = opts.projectName || 'General';
  const projectFolder = await ensureFolder(project, dateFolder);

  const init = await dfetch(`https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': file.type || 'application/octet-stream', 'X-Upload-Content-Length': String(file.size) },
    body: JSON.stringify({ name: file.name, parents: [projectFolder] }),
  });
  const location = init.headers.get('Location');
  if (!location) throw new Error('Drive did not return an upload URL');
  const item = await new Promise<DriveItem>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', location);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(JSON.parse(xhr.responseText)) : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed — network error'));
    xhr.send(file);
  });
  return { ...item, path: `${ROOT_NAME}/${opts.employeeName}/${date}/${project}/${file.name}` };
}

export async function listFolder(folderId: string): Promise<DriveItem[]> {
  const p = new URLSearchParams({
    q: `'${q(folderId)}' in parents and trashed = false`, orderBy: 'folder,name', pageSize: '200',
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink,thumbnailLink)', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  });
  return (await (await dfetch(`${API}/files?${p}`)).json()).files ?? [];
}

export async function downloadDriveBlob(fileId: string): Promise<Blob> {
  return (await dfetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`)).blob();
}

export const isFolder = (m: string) => m === FOLDER_MIME;
