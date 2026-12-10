import { APP_BUILD } from './api';
/** Client helpers for the 5 PM daily work report. */
export interface WRFile {
  id: string; itemId: string; name: string; mimeType: string; size: number; status: 'staged' | 'in_drive';
  driveFileId: string | null; driveLink: string | null; drivePath: string | null; createdAt: string;
}
export interface WRItem {
  id: string; project: string; taskId: string | null; description: string; status: 'pending' | 'approved' | 'rejected';
  feedback: string; reviewerName: string | null; reviewedAt: string | null; files: WRFile[];
}
export interface WorkReport {
  id: string; userId: string; reportDate: string; summary: string; hours: number | null; blockers: string; tomorrow: string;
  late: boolean; submittedAt: string; updatedAt: string; items: WRItem[];
}

/** Upload one file's bytes to a report item (binary body, with progress). */
export function uploadReportFile(itemId: string, file: File, onProgress?: (pct: number) => void): Promise<WRFile> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/work-reports/items/${itemId}/files`);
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

export async function fetchStagedBlob(fileId: string): Promise<Blob> {
  const res = await fetch(`/api/work-reports/files/${fileId}`, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Could not load file (${res.status})`;
    try { msg = (await res.json()).error || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return res.blob();
}

export const ddmmyyyy = (ymd: string) => `${ymd.slice(8, 10)}-${ymd.slice(5, 7)}-${ymd.slice(0, 4)}`;
