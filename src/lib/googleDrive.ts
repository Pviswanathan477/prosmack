import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  extractFirebaseAuthCode,
  isEmbeddedIframe,
  shouldAutoFallbackToRedirect,
} from '../utils/driveAuthHelpers';
import {
  buildDriveFolderLookupQuery,
  formatDriveDateFolder,
  isValidDriveId,
  PROSMACK_DRIVE_ROOT_FOLDER_ID,
  sanitizeDriveFolderName,
} from '../utils/driveHelpers';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Keep the OAuth access token strictly in memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;
let cachedUser: User | null = null;
let isSigningIn = false;
let lastRedirectError: unknown = null;

export interface DriveAuthSnapshot {
  connected: boolean;
  email: string | null;
  displayName: string | null;
  redirectError: unknown;
}

type DriveAuthListener = (state: DriveAuthSnapshot) => void;
const listeners = new Set<DriveAuthListener>();

function buildSnapshot(): DriveAuthSnapshot {
  return {
    connected: Boolean(cachedAccessToken && cachedUser),
    email: cachedAccessToken && cachedUser ? cachedUser.email : null,
    displayName: cachedAccessToken && cachedUser ? cachedUser.displayName : null,
    redirectError: lastRedirectError,
  };
}

function emitAuthState(): void {
  const snapshot = buildSnapshot();
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

export function getFirebaseProjectId(): string {
  return firebaseConfig.projectId || '';
}

export function clearDriveRedirectError(): void {
  if (lastRedirectError) {
    lastRedirectError = null;
    emitAuthState();
  }
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    cachedUser = user;
    if (!cachedAccessToken && !isSigningIn) {
      cachedAccessToken = null;
    }
  } else {
    cachedUser = null;
    cachedAccessToken = null;
  }
  emitAuthState();
});

// Capture Google Drive OAuth token when returning from a mobile full-page redirect sign-in.
if (typeof window !== 'undefined' && !isEmbeddedIframe()) {
  isSigningIn = true;
  getRedirectResult(auth)
    .then((result) => {
      if (result) {
        const credential = GoogleAuthProvider.credentialFromResult(result);
        if (credential?.accessToken) {
          cachedUser = result.user;
          cachedAccessToken = credential.accessToken;
          lastRedirectError = null;
          emitAuthState();
        }
      }
    })
    .catch((err) => {
      lastRedirectError = err;
      emitAuthState();
    })
    .finally(() => {
      isSigningIn = false;
    });
}

export function getDriveAuthState(): DriveAuthSnapshot {
  return buildSnapshot();
}

export function subscribeDriveAuth(listener: DriveAuthListener): () => void {
  listeners.add(listener);
  listener(buildSnapshot());
  return () => {
    listeners.delete(listener);
  };
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function connectGoogleDriveViaRedirect(): Promise<void> {
  lastRedirectError = null;
  isSigningIn = true;
  try {
    await signInWithRedirect(auth, provider);
  } catch (err) {
    isSigningIn = false;
    throw err;
  }
}

export async function connectGoogleDrive(): Promise<DriveAuthSnapshot> {
  lastRedirectError = null;
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Drive permission token was not returned. Please try again.');
    }
    cachedUser = result.user;
    cachedAccessToken = credential.accessToken;
    emitAuthState();
    return buildSnapshot();
  } catch (err) {
    const code = extractFirebaseAuthCode(err);
    // On top-level mobile / Vercel pages, automatically switch to redirect if the browser blocked the popup
    if (shouldAutoFallbackToRedirect(code, isEmbeddedIframe())) {
      await signInWithRedirect(auth, provider);
      return buildSnapshot();
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export async function disconnectGoogleDrive(): Promise<void> {
  cachedAccessToken = null;
  cachedUser = null;
  try {
    await auth.signOut();
  } finally {
    emitAuthState();
  }
}

function handleDriveUnauthorized(status: number): void {
  if (status === 401) {
    cachedAccessToken = null;
    emitAuthState();
  }
}

async function findOrCreateDriveFolder(
  folderName: string,
  parentId: string,
  accessToken: string
): Promise<{ id: string; name: string }> {
  const safeName = sanitizeDriveFolderName(folderName);
  const query = buildDriveFolderLookupQuery(safeName, parentId);
  const listUrl =
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}` +
    '&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true';

  const searchRes = await fetch(listUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!searchRes.ok) {
    handleDriveUnauthorized(searchRes.status);
    throw new Error(`Could not access Google Drive folder (${searchRes.status}).`);
  }

  const searchData = (await searchRes.json()) as { files?: Array<{ id: string; name: string }> };
  if (searchData.files && searchData.files.length > 0 && searchData.files[0].id) {
    return {
      id: searchData.files[0].id,
      name: searchData.files[0].name || safeName,
    };
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: safeName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId],
      }),
    }
  );

  if (!createRes.ok) {
    handleDriveUnauthorized(createRes.status);
    throw new Error(`Could not create project folder "${safeName}" in Google Drive (${createRes.status}).`);
  }

  const created = (await createRes.json()) as { id: string; name?: string };
  return {
    id: created.id,
    name: created.name || safeName,
  };
}

export interface UploadedDriveFileResult {
  driveFileId: string;
  driveFolderId: string;
  driveProjectFolder: string;
  driveDateFolder: string;
  driveParentPath: string;
  driveWebViewLink: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

/**
 * Ensures `<Prosmack Root>/<Employee Name>` folder exists in Google Drive.
 */
export async function ensureEmployeeDriveFolder(
  employeeName: string
): Promise<{ id: string; name: string; url: string }> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new Error('Please sign in with Google Drive first.');
  }
  const safeEmployee = sanitizeDriveFolderName(employeeName || 'Employee');
  const folder = await findOrCreateDriveFolder(
    safeEmployee,
    PROSMACK_DRIVE_ROOT_FOLDER_ID,
    accessToken
  );
  return {
    id: folder.id,
    name: folder.name,
    url: `https://drive.google.com/drive/folders/${encodeURIComponent(folder.id)}`,
  };
}

/**
 * Uploads any file into `<Prosmack Root>/<Employee Name>/<DD-MM-YYYY>/<Project Name>` via Google Drive resumable upload.
 */
export async function uploadFileToProjectDriveFolder(
  file: File,
  employeeName: string,
  projectFolderName: string,
  onProgress?: (percent: number) => void,
  uploadDate: Date = new Date()
): Promise<UploadedDriveFileResult> {
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new Error('Please sign in with Google Drive first.');
  }

  const safeEmployeeFolder = sanitizeDriveFolderName(employeeName || 'Employee');
  const safeDateFolder = formatDriveDateFolder(uploadDate);
  const safeProjectFolder = sanitizeDriveFolderName(projectFolderName || 'General Project');

  // 1. Employee Name folder inside Prosmack Drive root
  const employeeFolder = await findOrCreateDriveFolder(
    safeEmployeeFolder,
    PROSMACK_DRIVE_ROOT_FOLDER_ID,
    accessToken
  );

  // 2. Date folder (DD-MM-YYYY) inside Employee Name folder
  const dateFolder = await findOrCreateDriveFolder(
    safeDateFolder,
    employeeFolder.id,
    accessToken
  );

  // 3. Project Name folder inside Date folder
  const projectFolder = await findOrCreateDriveFolder(
    safeProjectFolder,
    dateFolder.id,
    accessToken
  );

  const mimeType = file.type || 'application/octet-stream';
  const initRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,mimeType,size,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({
        name: file.name,
        parents: [projectFolder.id],
      }),
    }
  );

  if (!initRes.ok) {
    handleDriveUnauthorized(initRes.status);
    throw new Error(`Could not start Google Drive upload (${initRes.status}).`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('Google Drive did not return a resumable upload session URL.');
  }

  const uploaded = await new Promise<{
    id: string;
    name?: string;
    mimeType?: string;
    size?: string;
    webViewLink?: string;
  }>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0 && onProgress) {
        onProgress(Math.min(99, Math.round((evt.loaded / evt.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as {
            id: string;
            name?: string;
            mimeType?: string;
            size?: string;
            webViewLink?: string;
          };
          onProgress?.(100);
          resolve(parsed);
        } catch {
          reject(new Error('Google Drive returned an unexpected response after upload.'));
        }
      } else {
        handleDriveUnauthorized(xhr.status);
        reject(new Error(`Google Drive upload failed (${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Network error while uploading to Google Drive.'));
    xhr.send(file);
  });

  if (!isValidDriveId(uploaded.id)) {
    throw new Error('Google Drive upload completed without a valid file ID.');
  }

  const fullPath = `${employeeFolder.name} / ${dateFolder.name} / ${projectFolder.name}`;

  return {
    driveFileId: uploaded.id,
    driveFolderId: projectFolder.id,
    driveProjectFolder: projectFolder.name,
    driveDateFolder: dateFolder.name,
    driveParentPath: fullPath,
    driveWebViewLink:
      uploaded.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(uploaded.id)}/view`,
    fileName: uploaded.name || file.name,
    mimeType: uploaded.mimeType || mimeType,
    sizeBytes: Number(uploaded.size) || file.size,
  };
}

/**
 * Downloads file bytes from Google Drive for in-app viewing or saving.
 */
export async function fetchDriveFileBlob(driveFileId: string): Promise<Blob> {
  if (!isValidDriveId(driveFileId)) {
    throw new Error('Invalid Google Drive file identifier.');
  }
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new Error('Sign in with Google to view this Google Drive file.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId.trim())}?alt=media&supportsAllDrives=true`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok) {
    handleDriveUnauthorized(res.status);
    throw new Error(`Unable to fetch file from Google Drive (${res.status}).`);
  }

  return res.blob();
}

/**
 * Deletes a file from Google Drive. Call ONLY after explicit user confirmation.
 */
export async function deleteDriveFile(driveFileId: string): Promise<void> {
  if (!isValidDriveId(driveFileId)) return;
  const accessToken = getDriveAccessToken();
  if (!accessToken) {
    throw new Error('Please sign in with Google to delete files from Google Drive.');
  }

  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId.trim())}?supportsAllDrives=true`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  if (!res.ok && res.status !== 404) {
    handleDriveUnauthorized(res.status);
    throw new Error(`Could not delete file from Google Drive (${res.status}).`);
  }
}
