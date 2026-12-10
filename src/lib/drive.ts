/**
 * Company Google Drive (client side).
 *
 * Employees never sign in to Google. The server holds the company Drive connection and
 * every file goes into the company folder:  <Root> / <Employee> / <DD-MM-YYYY> / <Project> / <file>
 * The browser asks the server for a one-file upload link, then sends the bytes straight to
 * Google (or, if that is blocked, through the server in < 4 MB chunks).
 */
import { APP_BUILD, api } from './api';

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const CHUNK = 15 * 256 * 1024; // 3.75 MB: a multiple of 256 KB and under the API's 4 MB body limit

export interface DriveItem { id: string; name: string; mimeType: string; size?: string; modifiedTime?: string; webViewLink?: string; iconLink?: string; thumbnailLink?: string }

export interface DriveStatus {
  oauthConfigured: boolean;
  connected: boolean;
  email?: string | null;
  connectedAt?: string | null;
  root: { id?: string; name: string | null; url?: string; canAdd?: boolean | null };
  error?: string;
}

// ── Status (cached, shared by all components) ──────────────────────────────
let statusCache: { at: number; value: DriveStatus } | null = null;
let inflight: Promise<DriveStatus> | null = null;

export async function getDriveStatus(fresh = false): Promise<DriveStatus> {
  if (!fresh && statusCache && Date.now() - statusCache.at < 60_000) return statusCache.value;
  if (!inflight) {
    inflight = api<{ status: DriveStatus }>('/drive/status')
      .then((r) => { statusCache = { at: Date.now(), value: r.status }; return r.status; })
      .finally(() => { inflight = null; });
  }
  return inflight;
}
export function refreshDriveStatus() {
  statusCache = null;
  window.dispatchEvent(new Event('prosmack:drive'));
}

/** Admin/Developer: start the one-time Google connect for the company Drive. */
export function connectCompanyDrive() { window.location.assign('/api/drive/oauth/start'); }
export async function disconnectCompanyDrive() {
  await api('/drive/disconnect', { body: {} });
  refreshDriveStatus();
}

// ── Upload ──────────────────────────────────────────────────────────────────
export function todayDDMMYYYY(d = new Date()): string {
  return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`;
}

function directPut(url: string, file: File, onProgress?: (pct: number) => void): Promise<DriveItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { try { resolve(JSON.parse(xhr.responseText)); return; } catch { /* fall through */ } }
      reject(Object.assign(new Error(`Upload failed (${xhr.status})`), { network: xhr.status === 0 }));
    };
    xhr.onerror = () => reject(Object.assign(new Error('network'), { network: true }));
    xhr.send(file);
  });
}

async function chunkPut(uploadId: string, start: number, body: Blob | null) {
  const res = await fetch(`/api/drive/uploads/${uploadId}/chunk`, {
    method: 'PUT', credentials: 'same-origin',
    headers: { 'X-Prosmack': '1', 'X-App-Build': APP_BUILD, 'Content-Type': 'application/octet-stream', 'X-Range-Start': String(start) },
    body: body ?? new Blob([]),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `Upload failed (${res.status})`);
  return j as { done: true; file: DriveItem } | { done: false; next: number };
}

/** Upload through our server in chunks, resuming from whatever Google already has. */
async function proxiedUpload(uploadId: string, file: File, onProgress?: (pct: number) => void): Promise<DriveItem> {
  let r = await chunkPut(uploadId, 0, null); // how much has Google got?
  while (!r.done) {
    const start = r.next;
    onProgress?.(Math.round((start / Math.max(1, file.size)) * 100));
    r = await chunkPut(uploadId, start, file.slice(start, Math.min(file.size, start + CHUNK)));
  }
  onProgress?.(100);
  return r.file;
}

/**
 * Upload into the company Drive. With `taskId` the file goes into the task assignee's folder
 * under the task's project; otherwise into the signed-in user's folder under `projectName`.
 */
export async function uploadTaskFile(
  file: File,
  opts: { taskId?: string; projectName?: string; onProgress?: (pct: number) => void },
): Promise<DriveItem & { path: string }> {
  const s = await api<{ uploadId: string; uploadUrl: string; path: string }>('/drive/uploads', {
    body: { fileName: file.name, mimeType: file.type || 'application/octet-stream', size: file.size, taskId: opts.taskId, projectName: opts.projectName },
  });
  let item: DriveItem;
  try {
    item = await directPut(s.uploadUrl, file, opts.onProgress);
  } catch (e) {
    if (!(e as any).network) throw e;
    item = await proxiedUpload(s.uploadId, file, opts.onProgress); // browser couldn't reach Google directly
  }
  return { ...item, path: s.path };
}

// ── Browse & preview ────────────────────────────────────────────────────────
export async function listFolder(folderId?: string): Promise<{ home: { id: string; name: string }; folderId: string; items: DriveItem[] }> {
  return api(`/drive/list${folderId ? `?folderId=${encodeURIComponent(folderId)}` : ''}`);
}

export async function downloadDriveBlob(fileId: string): Promise<Blob> {
  const res = await fetch(`/api/drive/files/${encodeURIComponent(fileId)}/content`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Could not load file (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.blob();
}

export const isFolder = (m: string) => m === FOLDER_MIME;
