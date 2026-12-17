import { APP_BUILD } from './api';

/** Client helpers for Upcoming projects (drafts that are not in Google Drive until confirmed). */
export interface UPFile {
  id: string; projectId: string; name: string; mimeType: string; size: number; status: 'staged' | 'in_drive';
  driveFileId: string | null; driveLink: string | null; drivePath: string | null; createdAt: string;
}
export interface UpcomingProject {
  id: string; name: string; company: string; notes: string; status: 'draft' | 'confirmed';
  taskId: string | null; assigneeName: string | null; createdByName: string | null; confirmedByName: string | null;
  createdAt: string; updatedAt: string; confirmedAt: string | null; files: UPFile[];
  works: { taskId: string; title: string; assigneeName: string }[];
}
export interface DriveMove { moved: number; staged: number; error?: string }

/** Upload one file's bytes to a draft (binary body). The server holds it; nothing goes to Drive. */
export function uploadDraftFile(projectId: string, file: File, onProgress?: (pct: number) => void): Promise<UPFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upcoming-projects/${projectId}/files`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Prosmack', '1');
    xhr.setRequestHeader('X-App-Build', APP_BUILD);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-File-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data: any = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { /* not json */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.file);
      else reject(new Error(data.error || (xhr.status === 413 ? 'File too large (max 4 MB)' : `Upload failed (${xhr.status})`)));
    };
    xhr.onerror = () => reject(new Error('Upload failed — network error'));
    xhr.send(file);
  });
}

export async function fetchDraftBlob(fileId: string): Promise<Blob> {
  const res = await fetch(`/api/upcoming-projects/files/${fileId}`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Could not load file (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.blob();
}
