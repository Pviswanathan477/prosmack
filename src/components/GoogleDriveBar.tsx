import React, { useEffect, useState } from 'react';
import { CheckCircle2, FolderOpen, HardDrive, Loader2, LogOut } from 'lucide-react';
import {
  connectGoogleDrive,
  disconnectGoogleDrive,
  DriveAuthSnapshot,
  getDriveAuthState,
  subscribeDriveAuth,
} from '../lib/googleDrive';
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
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return subscribeDriveAuth(setDriveAuth);
  }, []);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const state = await connectGoogleDrive();
      onToast?.(
        state.email
          ? `Google Drive connected as ${state.email}. Uploads will save into project folders.`
          : 'Google Drive connected.'
      );
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Google Drive sign-in was cancelled or blocked.';
      onToast?.(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await disconnectGoogleDrive();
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
      className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3 sm:px-5'
      }`}
    >
      <div className="flex items-center gap-3 min-w-0">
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
            {driveAuth.connected && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                Connected
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-xs text-neutral-500">
            {driveAuth.connected
              ? `Signed in as ${driveAuth.email || 'Google Account'} · Files save into Employee Name / Date / Project Name folders in Prosmack Drive.`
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
          <GoogleSignInButton onClick={handleConnect} disabled={busy} />
        )}
      </div>
    </section>
  );
};
