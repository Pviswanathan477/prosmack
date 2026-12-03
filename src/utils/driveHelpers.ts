import { TaskAttachment, TaskItem, TaskStatus, UserRole } from '../types.js';

export const PROSMACK_DRIVE_ROOT_FOLDER_ID = '1cYyhui2-Vw1juJCOjVhQeQKtJTLTypP8';
export const PROSMACK_DRIVE_ROOT_FOLDER_URL =
  'https://drive.google.com/drive/folders/1cYyhui2-Vw1juJCOjVhQeQKtJTLTypP8?usp=sharing';

export type DocumentViewerKind =
  | 'image'
  | 'pdf'
  | 'docx'
  | 'spreadsheet'
  | 'zip'
  | 'text'
  | 'video'
  | 'audio'
  | 'office_embed'
  | 'binary';

/**
 * Formats a date as a clean day-based folder name: DD-MM-YYYY (e.g. 30-11-2026).
 */
export function formatDriveDateFolder(date: Date = new Date()): string {
  const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const day = String(safeDate.getDate()).padStart(2, '0');
  const month = String(safeDate.getMonth() + 1).padStart(2, '0');
  const year = safeDate.getFullYear();
  return `${day}-${month}-${year}`;
}

/**
 * Sanitizes an employee or folder name for safe Google Drive folder creation.
 */
export function sanitizeDriveFolderName(rawName: string): string {
  const cleaned = String(rawName || '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || 'Project';
}

const GENERIC_PROJECT_NAMES = new Set(['prosmack client', 'client', 'general', 'n/a', 'none', '-']);

/**
 * Resolves the canonical project folder name for Google Drive uploads.
 * Saves directly under `<Root>/<Project Name>` without employee or date nesting.
 */
export function resolveProjectDriveFolderName(
  clientOrProject?: string,
  taskTitle?: string
): string {
  const rawProject = String(clientOrProject || '').trim();
  if (rawProject && !GENERIC_PROJECT_NAMES.has(rawProject.toLowerCase())) {
    return sanitizeDriveFolderName(rawProject);
  }
  const rawTitle = String(taskTitle || '').trim();
  if (rawTitle) {
    return sanitizeDriveFolderName(rawTitle);
  }
  return 'General Project';
}

export interface DriveUploadHierarchy {
  employeeFolder: string;
  dateFolder: string;
  projectFolder: string;
  fullPath: string;
}

/**
 * Resolves the 3-level Drive folder hierarchy:
 * `<Root>/<Employee Name>/<DD-MM-YYYY>/<Project Name>`
 */
export function resolveEmployeeDateProjectPath(
  employeeName: string | undefined,
  clientOrProject: string | undefined,
  taskTitle: string | undefined,
  date: Date = new Date()
): DriveUploadHierarchy {
  const rawEmp = String(employeeName || '').trim();
  const employeeFolder = rawEmp ? sanitizeDriveFolderName(rawEmp) : 'Employee';
  const dateFolder = formatDriveDateFolder(date);
  const projectFolder = resolveProjectDriveFolderName(clientOrProject, taskTitle);
  return {
    employeeFolder,
    dateFolder,
    projectFolder,
    fullPath: `${employeeFolder} / ${dateFolder} / ${projectFolder}`,
  };
}

/**
 * Escapes backslashes and single quotes for Google Drive v3 search queries.
 */
export function escapeDriveQueryString(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Builds a Google Drive v3 query to locate a non-trashed folder by exact name inside parentId.
 */
export function buildDriveFolderLookupQuery(folderName: string, parentId: string): string {
  const safeName = escapeDriveQueryString(sanitizeDriveFolderName(folderName));
  const safeParent = escapeDriveQueryString(parentId);
  return `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and '${safeParent}' in parents and trashed = false`;
}

/**
 * Validates a Google Drive file/folder ID before constructing URLs.
 */
export function isValidDriveId(id: string | undefined | null): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,160}$/.test(id.trim());
}

/**
 * Constructs a safe embeddable Google Drive preview URL for in-app viewing (never opens a new tab).
 */
export function buildGoogleDrivePreviewUrl(driveFileId: string): string | null {
  if (!isValidDriveId(driveFileId)) return null;
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId.trim())}/preview`;
}

/**
 * Human-readable file size formatter supporting B, KB, MB, GB, TB.
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return unitIndex === 0 ? `${Math.round(value)} B` : `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

/**
 * Extracts lowercase extension (without dot) from a file name.
 */
export function getFileExtension(fileName: string): string {
  const base = String(fileName || '').trim();
  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === base.length - 1) return '';
  return base.slice(lastDot + 1).toLowerCase();
}

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif', 'ico', 'jfif']);
const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods', 'xlsm', 'xlsb']);
const TEXT_EXTS = new Set([
  'txt',
  'md',
  'markdown',
  'json',
  'xml',
  'html',
  'htm',
  'css',
  'js',
  'jsx',
  'ts',
  'tsx',
  'py',
  'java',
  'c',
  'cpp',
  'h',
  'sql',
  'log',
  'yml',
  'yaml',
  'ini',
  'conf',
  'sh',
]);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac']);
const OFFICE_EMBED_EXTS = new Set(['doc', 'ppt', 'pptx', 'rtf', 'odt', 'odp']);

/**
 * Determines which in-app viewer renderer should handle a given attachment.
 */
export function classifyDocumentViewerKind(fileName: string, mimeType = ''): DocumentViewerKind {
  const ext = getFileExtension(fileName);
  const mime = String(mimeType || '').toLowerCase();

  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'image';
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (
    SPREADSHEET_EXTS.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'text/csv'
  ) {
    return 'spreadsheet';
  }
  if (
    ext === 'zip' ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'multipart/x-zip'
  ) {
    return 'zip';
  }
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (OFFICE_EMBED_EXTS.has(ext) || mime === 'application/msword' || mime.includes('powerpoint') || mime.includes('presentation')) {
    return 'office_embed';
  }
  if (TEXT_EXTS.has(ext) || mime.startsWith('text/') || mime === 'application/json' || mime === 'application/xml') {
    return 'text';
  }
  return 'binary';
}

/**
 * Short human-readable type badge for UI lists.
 */
export function getFileTypeBadge(fileName: string, mimeType = ''): string {
  const ext = getFileExtension(fileName);
  if (ext && ext.length <= 6) return ext.toUpperCase();
  const kind = classifyDocumentViewerKind(fileName, mimeType);
  switch (kind) {
    case 'image':
      return 'IMG';
    case 'pdf':
      return 'PDF';
    case 'docx':
      return 'DOCX';
    case 'spreadsheet':
      return 'XLS';
    case 'zip':
      return 'ZIP';
    case 'video':
      return 'VID';
    case 'audio':
      return 'AUD';
    case 'text':
      return 'TXT';
    case 'office_embed':
      return 'DOC';
    default:
      return 'FILE';
  }
}

export interface PendingDriveMigrationItem {
  task: TaskItem;
  attachment: TaskAttachment;
}

/**
 * Finds locally uploaded task attachments waiting to be moved into Google Drive
 * for the signed-in user (own tasks for Employees; all active tasks for Admin/Developer).
 */
export function collectPendingLocalAttachments(
  tasks: TaskItem[],
  currentUser: { id: string; role: UserRole } | null | undefined
): PendingDriveMigrationItem[] {
  if (!currentUser || !Array.isArray(tasks)) return [];
  const pending: PendingDriveMigrationItem[] = [];
  for (const task of tasks) {
    if (!task || task.status === TaskStatus.TRASHED) continue;
    if (currentUser.role === UserRole.EMPLOYEE && task.assignedToId !== currentUser.id) {
      continue;
    }
    if (!Array.isArray(task.attachments)) continue;
    for (const attachment of task.attachments) {
      if (
        attachment &&
        attachment.storageProvider !== 'google_drive' &&
        typeof attachment.storedName === 'string' &&
        attachment.storedName.trim().length > 0 &&
        !attachment.storedName.startsWith('drive-')
      ) {
        pending.push({ task, attachment });
      }
    }
  }
  return pending;
}
