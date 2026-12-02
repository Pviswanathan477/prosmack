import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  buildDriveFolderLookupQuery,
  formatDriveDateFolder,
  isValidDriveId,
  PROSMACK_DRIVE_ROOT_FOLDER_ID,
  sanitizeDriveFolderName,
} from '../utils/driveHelpers';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'];

export interface DriveConnectionState {
  connected: boolean;
  email: string | null;
  displayName: string | null;
  expiresAt: number;
  rootFolderId: string;
}

export interface DriveFolderRecord {
  id: string;
  name: string;
  webViewLink: string;
}

export interface DriveUploadedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  webViewLink: string;
  folderId: string;
  dateFolder: string;
  parentPath: string;
}

// Strictly in-memory OAuth token cache (NEVER written to localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
let cachedExpiresAt = 0;
let cachedEmail: string | null = null;
let cachedDisplayName: string | null = null;
let authListenerInitialized = false;

type Listener = (state: DriveConnectionState) => void;
const listeners = new Set<Listener>();

function getFirebaseAuth() {
  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  if (!authListenerInitialized) {
    authListenerInitialized = true;
    onAuthStateChanged(auth, (user) => {
      if (!user) {
        cachedAccessToken = null;
        cachedExpiresAt = 0;
        cachedEmail = null;
        cachedDisplayName = null;
        notifyListeners();
      } else {
        cachedEmail = user.email;
        cachedDisplayName = user.displayName;
        notifyListeners();
      }
    });
  }
  return auth;
}

function notifyListeners(): void {
  const snapshot = getDriveConnectionState();
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getActiveDriveToken(): string | null {
  if (!cachedAccessToken) return null;
  if (Date.now() >= cachedExpiresAt) {
    cachedAccessToken = null;
    cachedExpiresAt = 0;
    notifyListeners();
    return null;
  }
  return cachedAccessToken;
}

export function getDriveConnectionState(): DriveConnectionState {
  const active = Boolean(getActiveDriveToken());
  return {
    connected: active,
    email: active ? cachedEmail : null,
    displayName: active ? cachedDisplayName : null,
    expiresAt: active ? cachedExpiresAt : 0,
    rootFolderId: PROSMACK_DRIVE_ROOT_FOLDER_ID,
  };
}

export function subscribeDriveConnection(listener: Listener): () => void {
  getFirebaseAuth();
  listeners.add(listener);
  listener(getDriveConnectionState());
  return () => {
    listeners.delete(listener);
  };
}

export async function signInWithGoogleDrive(): Promise<DriveConnectionState> {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'consent' });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken;
  if (!token) {
    throw new Error('Google Drive access token was not returned. Please grant Drive access and try again.');
  }

  cachedAccessToken = token;
  cachedExpiresAt = Date.now() + 50 * 60 * 1000; // 50 minutes in memory
  cachedEmail = result.user.email;
  cachedDisplayName = result.user.displayName;
  notifyListeners();
  return getDriveConnectionState();
}

export async function signOutGoogleDrive(): Promise<void> {
  const auth = getFirebaseAuth();
  cachedAccessToken = null;
  cachedExpiresAt = 0;
  cachedEmail = null;
  cachedDisplayName = null;
  notifyListeners();
  try {
    await signOut(auth);
  } catch {
    // Ignore sign-out cleanup errors
  }
}

async function driveJsonRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const token = getActiveDriveToken();
  if (!token) {
    throw new Error('Google Drive session is not connected. Please sign in with Google first.');
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    cachedAccessToken = null;
    cachedExpiresAt = 0;
    notifyListeners();
    throw new Error('Google Drive session expired. Please sign in with Google again.');
  }

  if (!res.ok) {
    let details = `Google Drive request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) details = errBody.error.message;
    } catch {
      // Ignore parse failure
    }
    throw new Error(details);
  }
  return (await res.json()) as T;
}

/**
 * Finds an existing non-trashed folder inside parentId, or creates it if missing.
 */
export async function findOrCreateDriveFolder(
  folderName: string,
  parentId: string = PROSMACK_DRIVE_ROOT_FOLDER_ID
): Promise<DriveFolderRecord> {
  const safeName = sanitizeDriveFolderName(folderName);
  const q = buildDriveFolderLookupQuery(safeName, parentId);
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name,webViewLink)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    pageSize: '5',
  });

  const searchRes = await driveJsonRequest<{ files?: Array<{ id: string; name: string; webViewLink?: string }> }>(
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`
  );

  const existing = searchRes.files?.[0];
  if (existing?.id) {
    return {
      id: existing.id,
      name: existing.name || safeName,
      webViewLink: existing.webViewLink || `https://drive.google.com/drive/folders/${existing.id}`,
    };
  }

  const created = await driveJsonRequest<{ id: string; name: string; webViewLink?: string }>(
    'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: safeName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );

  return {
    id: created.id,
    name: created.name || safeName,
    webViewLink: created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

/**
 * Ensures a project folder exists directly under the shared Prosmack Drive root folder:
 * `<Root>/<Project Name>` (no employee or date subfolders).
 */
export async function ensureProjectDriveFolder(projectName: string): Promise<{
  projectFolder: DriveFolderRecord;
  parentPath: string;
}> {
  const projectFolder = await findOrCreateDriveFolder(projectName, PROSMACK_DRIVE_ROOT_FOLDER_ID);
  return {
    projectFolder,
    parentPath: projectFolder.name,
  };
}

/**
 * Ensures an employee folder exists directly under the shared Prosmack Drive root folder.
 */
export async function ensureEmployeeDriveFolder(employeeName: string): Promise<DriveFolderRecord> {
  return findOrCreateDriveFolder(employeeName, PROSMACK_DRIVE_ROOT_FOLDER_ID);
}

/**
 * Legacy helper kept for compatibility; new uploads use ensureProjectDriveFolder directly.
 */
export async function ensureEmployeeDailyDriveFolder(
  employeeName: string,
  existingEmployeeFolderId?: string,
  date: Date = new Date()
): Promise<{
  employeeFolder: DriveFolderRecord;
  dateFolder: DriveFolderRecord;
  parentPath: string;
}> {
  let employeeFolder: DriveFolderRecord | null = null;

  if (isValidDriveId(existingEmployeeFolderId)) {
    try {
      const check = await driveJsonRequest<{ id: string; name: string; trashed?: boolean; webViewLink?: string }>(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingEmployeeFolderId)}?supportsAllDrives=true&fields=id,name,trashed,webViewLink`
      );
      if (check?.id && !check.trashed) {
        employeeFolder = {
          id: check.id,
          name: check.name || sanitizeDriveFolderName(employeeName),
          webViewLink: check.webViewLink || `https://drive.google.com/drive/folders/${check.id}`,
        };
      }
    } catch {
      // Folder may have been moved/removed; fall through and find/create under root
    }
  }

  if (!employeeFolder) {
    employeeFolder = await ensureEmployeeDriveFolder(employeeName);
  }

  const dateFolderLabel = formatDriveDateFolder(date);
  const dateFolder = await findOrCreateDriveFolder(dateFolderLabel, employeeFolder.id);

  return {
    employeeFolder,
    dateFolder,
    parentPath: `${employeeFolder.name} / ${dateFolder.name}`,
  };
}

/**
 * Uploads any file (any type, unlimited size) directly to Google Drive using Resumable Upload API.
 * Streams the browser File directly to Drive with real-time progress reporting.
 */
export async function uploadFileToDriveResumable(
  file: File,
  parentFolderId: string,
  dateFolderName: string,
  parentPath: string,
  onProgress?: (percent: number) => void
): Promise<DriveUploadedFile> {
  const token = getActiveDriveToken();
  if (!token) {
    throw new Error('Google Drive is not connected. Sign in with Google to upload.');
  }

  const contentType = file.type || 'application/octet-stream';

  // Step 1: Initiate resumable upload session
  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': contentType,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({
        name: file.name,
        parents: [parentFolderId],
      }),
    }
  );

  if (initRes.status === 401) {
    cachedAccessToken = null;
    cachedExpiresAt = 0;
    notifyListeners();
    throw new Error('Google Drive session expired. Please sign in with Google again.');
  }

  if (!initRes.ok) {
    let msg = `Failed to start Google Drive upload (${initRes.status})`;
    try {
      const err = (await initRes.json()) as { error?: { message?: string } };
      if (err?.error?.message) msg = err.error.message;
    } catch {
      // Ignore parse failure
    }
    throw new Error(msg);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive did not return a resumable upload session URL.');
  }

  // Step 2: Stream file bytes with XHR for real-time progress and unlimited file sizes
  const uploaded = await new Promise<{
    id: string;
    name?: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const pct = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          reject(new Error('Unexpected response from Google Drive after upload.'));
        }
      } else {
        reject(new Error(`Google Drive upload failed (${xhr.status}). Please retry.`));
      }
    };

    xhr.onerror = () => {
      reject(new Error(`Network error while uploading "${file.name}" to Google Drive.`));
    };

    xhr.send(file);
  });

  return {
    id: uploaded.id,
    name: uploaded.name || file.name,
    mimeType: uploaded.mimeType || contentType,
    sizeBytes: Number(uploaded.size) || file.size,
    webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
    folderId: parentFolderId,
    dateFolder: dateFolderName,
    parentPath,
  };
}

/**
 * Downloads file bytes directly from Google Drive for in-app viewing (images, PDFs, DOCX, XLSX, ZIP, video, text).
 */
export async function fetchDriveFileBlob(fileId: string): Promise<{ blob: Blob; mimeType: string }> {
  if (!isValidDriveId(fileId)) {
    throw new Error('Invalid Google Drive file identifier.');
  }
  const token = getActiveDriveToken();
  if (!token) {
    throw new Error('Sign in with Google Drive to load this file.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    cachedExpiresAt = 0;
    notifyListeners();
    throw new Error('Google Drive session expired. Please sign in with Google again.');
  }

  if (!res.ok) {
    throw new Error(`Could not load file from Google Drive (${res.status}). Ensure your Google account has access to the shared folder.`);
  }

  const blob = await res.blob();
  const mimeType = res.headers.get('content-type') || blob.type || 'application/octet-stream';
  return { blob, mimeType };
}

/**
 * Deletes a file from Google Drive (call ONLY after explicit user confirmation).
 */
export async function deleteDriveFile(fileId: string): Promise<void> {
  if (!isValidDriveId(fileId)) return;
  const token = getActiveDriveToken();
  if (!token) return;
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Failed to remove file from Google Drive (${res.status}).`);
  }
}
