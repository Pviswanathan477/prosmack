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
  PendingDriveMigrationItem,
  PROSMACK_DRIVE_ROOT_FOLDER_ID,
  resolveEmployeeDateProjectPath,
  sanitizeDriveFolderName,
} from '../utils/driveHelpers';
import { apiRequest, getAuthToken } from './api';

export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'] as const;

const DRIVE_TOKEN_TTL_SECONDS = 3300; // 55 minutes (Google OAuth access tokens expire at 60m)

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);

const provider = new GoogleAuthProvider();
for (const scope of DRIVE_SCOPES) {
  provider.addScope(scope);
}
provider.setCustomParameters({ prompt: 'select_account' });

// Keep the OAuth access token strictly in memory (never localStorage or sessionStorage).
let cachedAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
let cachedUser: User | null = null;
let cachedServerProfile: { email: string | null; displayName: string | null } | null = null;
let hadFirebaseUser = false;
let isSigningIn = false;
let lastRedirectError: unknown = null;
let restorePromise: Promise<DriveAuthSnapshot> | null = null;

export interface DriveAuthSnapshot {
  connected: boolean;
  email: string | null;
  displayName: string | null;
  signedInEmail: string | null;
  sessionExpired: boolean;
  redirectError: unknown;
}

type DriveAuthListener = (state: DriveAuthSnapshot) => void;
const listeners = new Set<DriveAuthListener>();

export interface DrivePendingSyncState {
  syncing: boolean;
  pendingCount: number;
  currentIndex: number;
  totalCount: number;
  currentFileName: string | null;
  lastError: string | null;
}

let driveSyncState: DrivePendingSyncState = {
  syncing: false,
  pendingCount: 0,
  currentIndex: 0,
  totalCount: 0,
  currentFileName: null,
  lastError: null,
};

type DriveSyncListener = (state: DrivePendingSyncState) => void;
const syncListeners = new Set<DriveSyncListener>();
let activeMigrationPromise: Promise<{ movedCount: number; skippedMissingCount: number; errorMessage: string | null }> | null =
  null;
const sessionMigratedAttachmentIds = new Set<string>();
const sessionMissingLocalAttachmentIds = new Set<string>();

function emitSyncState(): void {
  const snapshot = { ...driveSyncState };
  for (const listener of syncListeners) {
    try {
      listener(snapshot);
    } catch {
      // Ignore individual subscriber errors
    }
  }
}

export function getDriveSyncState(): DrivePendingSyncState {
  return { ...driveSyncState };
}

export function subscribeDriveSyncState(listener: DriveSyncListener): () => void {
  syncListeners.add(listener);
  listener({ ...driveSyncState });
  return () => {
    syncListeners.delete(listener);
  };
}

export function setDrivePendingLocalCount(count: number): void {
  const normalized = Math.max(0, Math.floor(count));
  if (driveSyncState.pendingCount !== normalized) {
    driveSyncState = { ...driveSyncState, pendingCount: normalized };
    emitSyncState();
  }
}

function hasValidInMemoryToken(): boolean {
  if (!cachedAccessToken) return false;
  if (cachedTokenExpiresAt > 0 && Date.now() >= cachedTokenExpiresAt) {
    return false;
  }
  return true;
}

function buildSnapshot(): DriveAuthSnapshot {
  const tokenValid = hasValidInMemoryToken();
  const identityEmail = cachedUser?.email || cachedServerProfile?.email || null;
  const identityName = cachedUser?.displayName || cachedServerProfile?.displayName || null;
  const hasIdentity = Boolean(cachedUser || cachedServerProfile);

  return {
    connected: Boolean(tokenValid && hasIdentity),
    email: tokenValid && hasIdentity ? identityEmail : null,
    displayName: tokenValid && hasIdentity ? identityName : null,
    signedInEmail: identityEmail,
    sessionExpired: Boolean(!tokenValid && cachedUser),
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

async function persistDriveSessionToServer(
  accessToken: string,
  user: User | null
): Promise<void> {
  if (!getAuthToken()) return;
  try {
    await apiRequest('/api/drive/session', {
      method: 'POST',
      body: JSON.stringify({
        accessToken,
        email: user?.email || undefined,
        displayName: user?.displayName || undefined,
        expiresInSeconds: DRIVE_TOKEN_TTL_SECONDS,
      }),
    });
  } catch {
    // Non-fatal: Drive continues working in memory even if cookie sync defers
  }
}

async function clearDriveSessionOnServer(): Promise<void> {
  try {
    await fetch('/api/drive/session/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'X-Requested-With': 'prosmack',
      },
    });
  } catch {
    // Non-fatal cleanup error
  }
}

function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  const win = window as unknown as { google?: { accounts?: { oauth2?: unknown } } };
  if (win.google?.accounts?.oauth2) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(win.google?.accounts?.oauth2)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      setTimeout(() => resolve(Boolean(win.google?.accounts?.oauth2)), 2000);
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(win.google?.accounts?.oauth2));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

async function trySilentGoogleTokenRefresh(loginHint?: string | null): Promise<string | null> {
  const clientId = (firebaseConfig as { oAuthClientId?: string }).oAuthClientId;
  if (!clientId || !loginHint) return null;
  const loaded = await loadGisScript();
  if (!loaded) return null;

  const win = window as unknown as {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (cfg: {
            client_id: string;
            scope: string;
            hint?: string;
            callback: (resp: { access_token?: string; expires_in?: number; error?: string }) => void;
            error_callback?: (err: unknown) => void;
          }) => { requestAccessToken: (opts?: { prompt?: string; hint?: string }) => void };
        };
      };
    };
  };

  const oauth2 = win.google?.accounts?.oauth2;
  if (!oauth2) return null;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (token: string | null) => {
      if (settled) return;
      settled = true;
      resolve(token);
    };
    const timer = setTimeout(() => finish(null), 3000);
    try {
      const client = oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPES.join(' '),
        hint: loginHint,
        callback: (resp) => {
          clearTimeout(timer);
          if (resp?.access_token && !resp.error) {
            finish(resp.access_token);
          } else {
            finish(null);
          }
        },
        error_callback: () => {
          clearTimeout(timer);
          finish(null);
        },
      });
      client.requestAccessToken({ prompt: '', hint: loginHint });
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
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
    hadFirebaseUser = true;
  } else {
    cachedUser = null;
    if (hadFirebaseUser) {
      hadFirebaseUser = false;
      cachedAccessToken = null;
      cachedTokenExpiresAt = 0;
      cachedServerProfile = null;
      void clearDriveSessionOnServer();
    } else if (!cachedServerProfile) {
      cachedAccessToken = null;
      cachedTokenExpiresAt = 0;
    }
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
          hadFirebaseUser = true;
          cachedAccessToken = credential.accessToken;
          cachedTokenExpiresAt = Date.now() + DRIVE_TOKEN_TTL_SECONDS * 1000;
          cachedServerProfile = {
            email: result.user.email,
            displayName: result.user.displayName,
          };
          lastRedirectError = null;
          void persistDriveSessionToServer(credential.accessToken, result.user);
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

/**
 * Restores Google Drive connection across browser refreshes using the encrypted
 * HttpOnly server session cookie (keeping tokens strictly in JS memory) and
 * optionally attempts a silent Google token refresh when expired.
 */
export async function restoreDriveSession(): Promise<DriveAuthSnapshot> {
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    try {
      await auth.authStateReady();
      if (auth.currentUser) {
        cachedUser = auth.currentUser;
        hadFirebaseUser = true;
      }

      if (!hasValidInMemoryToken() && getAuthToken()) {
        try {
          const res = await apiRequest<{
            connected?: boolean;
            accessToken?: string | null;
            email?: string | null;
            displayName?: string | null;
            expiresAt?: number | null;
          }>('/api/drive/session');

          if (res?.connected && res.accessToken) {
            cachedAccessToken = res.accessToken;
            cachedTokenExpiresAt =
              typeof res.expiresAt === 'number' && res.expiresAt > Date.now()
                ? res.expiresAt
                : Date.now() + DRIVE_TOKEN_TTL_SECONDS * 1000;
            cachedServerProfile = {
              email: res.email || cachedUser?.email || null,
              displayName: res.displayName || cachedUser?.displayName || null,
            };
          }
        } catch {
          // Non-fatal: continue to silent GIS check if Firebase user exists
        }
      }

      if (!hasValidInMemoryToken() && cachedUser?.email) {
        const silentToken = await trySilentGoogleTokenRefresh(cachedUser.email);
        if (silentToken) {
          cachedAccessToken = silentToken;
          cachedTokenExpiresAt = Date.now() + DRIVE_TOKEN_TTL_SECONDS * 1000;
          cachedServerProfile = {
            email: cachedUser.email,
            displayName: cachedUser.displayName,
          };
          await persistDriveSessionToServer(silentToken, cachedUser);
        }
      }

      emitAuthState();
      return buildSnapshot();
    } finally {
      restorePromise = null;
    }
  })();

  return restorePromise;
}

export function clearDriveMemoryState(): void {
  cachedAccessToken = null;
  cachedTokenExpiresAt = 0;
  cachedServerProfile = null;
  sessionMigratedAttachmentIds.clear();
  sessionMissingLocalAttachmentIds.clear();
  driveSyncState = {
    syncing: false,
    pendingCount: 0,
    currentIndex: 0,
    totalCount: 0,
    currentFileName: null,
    lastError: null,
  };
  emitAuthState();
  emitSyncState();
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
  return hasValidInMemoryToken() ? cachedAccessToken : null;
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
    hadFirebaseUser = true;
    cachedAccessToken = credential.accessToken;
    cachedTokenExpiresAt = Date.now() + DRIVE_TOKEN_TTL_SECONDS * 1000;
    cachedServerProfile = {
      email: result.user.email,
      displayName: result.user.displayName,
    };
    await persistDriveSessionToServer(credential.accessToken, result.user);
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
  cachedTokenExpiresAt = 0;
  cachedUser = null;
  cachedServerProfile = null;
  hadFirebaseUser = false;
  try {
    await Promise.allSettled([auth.signOut(), clearDriveSessionOnServer()]);
  } finally {
    emitAuthState();
  }
}

function handleDriveUnauthorized(status: number): void {
  if (status === 401) {
    cachedAccessToken = null;
    cachedTokenExpiresAt = 0;
    void clearDriveSessionOnServer();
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
 * Moves any files uploaded while Google Drive was disconnected into Google Drive
 * storage (`<Employee Name>/<DD-MM-YYYY>/<Project Name>`) once signed in,
 * then updates task metadata and removes temporary local copies on the server.
 */
export async function syncPendingLocalAttachmentsToDrive(
  pendingItems: PendingDriveMigrationItem[],
  onWorkspaceRefresh: () => Promise<void>,
  options: { includePreviouslyMissing?: boolean } = {}
): Promise<{ movedCount: number; skippedMissingCount: number; errorMessage: string | null }> {
  if (activeMigrationPromise) return activeMigrationPromise;

  if (options.includePreviouslyMissing) {
    sessionMissingLocalAttachmentIds.clear();
  }

  const eligible = pendingItems.filter(
    ({ attachment }) =>
      !sessionMigratedAttachmentIds.has(attachment.id) &&
      !sessionMissingLocalAttachmentIds.has(attachment.id)
  );

  if (eligible.length === 0 || !getDriveAccessToken()) {
    return { movedCount: 0, skippedMissingCount: 0, errorMessage: null };
  }

  activeMigrationPromise = (async () => {
    let movedCount = 0;
    let skippedMissingCount = 0;
    let errorMessage: string | null = null;

    driveSyncState = {
      ...driveSyncState,
      syncing: true,
      currentIndex: 0,
      totalCount: eligible.length,
      currentFileName: eligible[0].attachment.fileName,
      lastError: null,
    };
    emitSyncState();

    try {
      for (let i = 0; i < eligible.length; i += 1) {
        if (!getDriveAccessToken()) {
          errorMessage = 'Google Drive session expired. Please reconnect to finish moving local files.';
          break;
        }

        const { task, attachment } = eligible[i];
        driveSyncState = {
          ...driveSyncState,
          syncing: true,
          currentIndex: i + 1,
          totalCount: eligible.length,
          currentFileName: attachment.fileName,
        };
        emitSyncState();

        const authToken = getAuthToken();
        const headers = new Headers();
        if (authToken) {
          headers.set('Authorization', `Bearer ${authToken}`);
          headers.set('X-Prosmack-Token', authToken);
        }

        const fileRes = await fetch(`/api/uploads/${encodeURIComponent(attachment.storedName)}`, {
          credentials: 'same-origin',
          headers,
        });

        if (fileRes.status === 404 || fileRes.status === 410) {
          sessionMissingLocalAttachmentIds.add(attachment.id);
          skippedMissingCount += 1;
          continue;
        }

        if (!fileRes.ok) {
          errorMessage = `Could not read local file "${attachment.fileName}" (${fileRes.status}).`;
          continue;
        }

        const blob = await fileRes.blob();
        const fileObj = new File([blob], attachment.fileName, {
          type: attachment.mimeType || blob.type || 'application/octet-stream',
        });

        const parsedDate = attachment.uploadedAt ? new Date(attachment.uploadedAt) : new Date();
        const uploadDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
        const hierarchy = resolveEmployeeDateProjectPath(
          attachment.uploadedByName || task.assignedToName || 'Employee',
          attachment.driveProjectFolder || task.clientOrProject,
          task.title,
          uploadDate
        );

        const driveRes = await uploadFileToProjectDriveFolder(
          fileObj,
          hierarchy.employeeFolder,
          hierarchy.projectFolder,
          undefined,
          uploadDate
        );

        await apiRequest(
          `/api/tasks/${encodeURIComponent(task.id)}/attachments/${encodeURIComponent(attachment.id)}/promote-drive`,
          {
            method: 'POST',
            body: JSON.stringify(driveRes),
          }
        );

        sessionMigratedAttachmentIds.add(attachment.id);
        movedCount += 1;
      }

      if (movedCount > 0) {
        await onWorkspaceRefresh();
      }
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'Could not move local files to Google Drive.';
    } finally {
      driveSyncState = {
        ...driveSyncState,
        syncing: false,
        currentIndex: 0,
        totalCount: 0,
        currentFileName: null,
        lastError: errorMessage,
      };
      emitSyncState();
      activeMigrationPromise = null;
    }

    return { movedCount, skippedMissingCount, errorMessage };
  })();

  return activeMigrationPromise;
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
