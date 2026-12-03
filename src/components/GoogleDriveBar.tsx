import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  LogOut,
  X,
} from 'lucide-react';
import {
  clearDriveRedirectError,
  connectGoogleDrive,
  connectGoogleDriveViaRedirect,
  disconnectGoogleDrive,
  DriveAuthSnapshot,
  DrivePendingSyncState,
  getDriveAuthState,
  getDriveSyncState,
  getFirebaseProjectId,
  subscribeDriveAuth,
  subscribeDriveSyncState,
} from '../lib/googleDrive';
import {
  classifyDriveAuthError,
  DriveAuthErrorDiagnosis,
  isEmbeddedIframe,
} from '../utils/driveAuthHelpers';
import { PROSMACK_DRIVE_ROOT_FOLDER_URL } from '../utils/driveHelpers';

interface GoogleDriveBarProps {
  onToast?: (message: string, tone?: 'info' | 'error') => void;
  compact?: boolean;
}

export const GoogleSignInButton: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  label?: string;
}> = ({ onClick, disabled, label = 'Sign in with Google' }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-busy={disabled}
    className="inline-flex min-h-[38px] items-center justify-center gap-2.5 rounded-lg border border-[#747775]/40 bg-white px-3.5 py-2 text-xs font-medium text-[#1F1F1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-[#F8FAFD] hover:border-[#747775]/70 active:bg-[#EEF2F6] disabled:opacity-60 transition-colors cursor-pointer"
  >
    {disabled ? (
      <Loader2 className="h-4 w-4 animate-spin text-[#4285F4]" />
    ) : (
      <svg
        version="1.1"
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 48 48"
        className="h-4 w-4 shrink-0 block"
        aria-hidden="true"
      >
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
        <path fill="none" d="M0 0h48v48H0z" />
      </svg>
    )}
    <span>{label}</span>
  </button>
);

export const GoogleDriveBar: React.FC<GoogleDriveBarProps> = ({ onToast, compact = false }) => {
  const [driveAuth, setDriveAuth] = useState<DriveAuthSnapshot>(() => getDriveAuthState());
  const [syncState, setSyncState] = useState<DrivePendingSyncState>(() => getDriveSyncState());
  const [busy, setBusy] = useState(false);
  const [authIssue, setAuthIssue] = useState<DriveAuthErrorDiagnosis | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  const diagnoseError = (err: unknown): DriveAuthErrorDiagnosis =>
    classifyDriveAuthError(err, {
      hostname: typeof window !== 'undefined' ? window.location.hostname : '',
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      isIframe: isEmbeddedIframe(),
      firebaseProjectId: getFirebaseProjectId(),
    });

  useEffect(() => {
    const unsubAuth = subscribeDriveAuth((state) => {
      setDriveAuth(state);
      if (state.connected) {
        setAuthIssue(null);
      } else if (state.redirectError) {
        setAuthIssue(diagnoseError(state.redirectError));
      }
    });
    const unsubSync = subscribeDriveSyncState((state) => {
      setSyncState(state);
    });
    return () => {
      unsubAuth();
      unsubSync();
    };
  }, []);

  const handleConnect = async () => {
    setBusy(true);
    setAuthIssue(null);
    clearDriveRedirectError();
    try {
      const state = await connectGoogleDrive();
      if (state.connected) {
        onToast?.(
          state.email
            ? `Google Drive connected as ${state.email}.`
            : 'Google Drive connected.'
        );
      }
    } catch (err) {
      const diagnosis = diagnoseError(err);
      setAuthIssue(diagnosis);
      onToast?.(diagnosis.title, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRedirectConnect = async () => {
    setBusy(true);
    setAuthIssue(null);
    clearDriveRedirectError();
    try {
      await connectGoogleDriveViaRedirect();
    } catch (err) {
      const diagnosis = diagnoseError(err);
      setAuthIssue(diagnosis);
      onToast?.(diagnosis.title, 'error');
      setBusy(false);
    }
  };

  const handleCopyDomain = async (domain: string) => {
    try {
      await navigator.clipboard.writeText(domain);
      setCopiedDomain(true);
      onToast?.(`Copied "${domain}". Add it under Firebase Authorized domains.`);
      setTimeout(() => setCopiedDomain(false), 2500);
    } catch {
      onToast?.(`Add "${domain}" under Firebase Authorized domains.`);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await disconnectGoogleDrive();
      setAuthIssue(null);
      onToast?.('Disconnected from Google Drive.');
    } catch {
      onToast?.('Could not disconnect Google Drive.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Google Drive access"
      className={`rounded-2xl border border-neutral-200 bg-white ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3 sm:px-5'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
              driveAuth.connected
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-neutral-200 bg-neutral-50 text-neutral-700'
            }`}
          >
            {driveAuth.connected ? (
              <CheckCircle2 className="h-4 w-4" />
            ) : (
              <HardDrive className="h-4 w-4" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xs sm:text-sm font-bold text-neutral-950">
                Google Drive Project Files
              </h2>
              {driveAuth.connected ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                  Connected
                </span>
              ) : driveAuth.sessionExpired ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  Reconnect Needed
                </span>
              ) : null}
              {syncState.pendingCount > 0 && !syncState.syncing && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                  {syncState.pendingCount} Queued Locally
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-neutral-500 sm:truncate">
              {driveAuth.connected
                ? syncState.syncing
                  ? `Moving ${syncState.currentIndex}/${syncState.totalCount} local file(s) to Google Drive: ${syncState.currentFileName || '...'}`
                  : `Signed in as ${driveAuth.email || 'Google Account'} · Files save into Employee Name / Date / Project Name folders in Prosmack Drive.`
                : driveAuth.sessionExpired && driveAuth.signedInEmail
                  ? `Google Drive token expired for ${driveAuth.signedInEmail}. Reconnect to upload${
                      syncState.pendingCount > 0 ? ` and move ${syncState.pendingCount} local file(s) to Drive.` : '.'
                    }`
                  : syncState.pendingCount > 0
                    ? `${syncState.pendingCount} uploaded ${
                        syncState.pendingCount === 1 ? 'file is' : 'files are'
                      } saved locally — sign in with Google to move ${
                        syncState.pendingCount === 1 ? 'it' : 'them'
                      } to Google Drive automatically.`
                    : 'Sign in with Google to organize uploads into Employee Name / Date / Project Name folders in Prosmack Drive and view Drive files in-app.'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {driveAuth.connected ? (
            <>
              <a
                href={PROSMACK_DRIVE_ROOT_FOLDER_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:border-neutral-900 hover:text-neutral-950 transition-colors"
              >
                <FolderOpen className="h-3.5 w-3.5 text-[#E10613]" />
                <span>Open Drive Folder</span>
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={handleDisconnect}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:border-[#E10613] hover:text-[#E10613] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </button>
            </>
          ) : (
            <GoogleSignInButton
              onClick={handleConnect}
              disabled={busy}
              label={driveAuth.sessionExpired ? 'Reconnect Google Drive' : 'Sign in with Google'}
            />
          )}
        </div>
      </div>

      {syncState.syncing && (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-medium text-emerald-900">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-emerald-700" />
          <span className="truncate">
            Moving locally uploaded files to Google Drive ({syncState.currentIndex}/{syncState.totalCount}):{' '}
            <strong className="font-semibold">{syncState.currentFileName}</strong>
          </span>
        </div>
      )}

      {authIssue && !driveAuth.connected && (
        <div
          role="alert"
          className="mt-3 flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-950 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-amber-950">{authIssue.title}</p>
              <p className="leading-relaxed text-amber-900/90 break-words">{authIssue.message}</p>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {authIssue.unauthorizedDomain && (
                  <button
                    type="button"
                    onClick={() => handleCopyDomain(authIssue.unauthorizedDomain!)}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:border-amber-600 transition-colors cursor-pointer"
                  >
                    {copiedDomain ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-700" />
                        <span>Copied {authIssue.unauthorizedDomain}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy Domain: {authIssue.unauthorizedDomain}</span>
                      </>
                    )}
                  </button>
                )}
                {authIssue.showRedirectOption && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRedirectConnect}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-neutral-950 px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#E10613] disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Sign in via Full-Page Redirect</span>
                  </button>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss sign-in notice"
            onClick={() => {
              setAuthIssue(null);
              clearDriveRedirectError();
            }}
            className="self-end sm:self-start rounded-md p-1 text-amber-800 hover:bg-amber-100 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </section>
  );
};
