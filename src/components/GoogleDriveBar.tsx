import React, { useEffect, useState } from 'react';
import { CheckCircle2, FolderKanban, HardDrive, LogOut } from 'lucide-react';
import {
  DriveConnectionState,
  getDriveConnectionState,
  signInWithGoogleDrive,
  signOutGoogleDrive,
  subscribeDriveConnection,
} from '../lib/googleDrive';

interface GoogleDriveBarProps {
  roleContext: 'admin' | 'employee';
  employeeName?: string;
  onToast: (message: string, tone?: 'info' | 'error') => void;
  onConnectionChange?: (state: DriveConnectionState) => void;
}

const GoogleGLogo: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.11A12 12 0 0 0 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.29 14.28A7.21 7.21 0 0 1 4.91 12c0-.79.14-1.56.38-2.28V6.61H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.39l4-3.11z"
    />
    <path
      fill="#EA4335"
      d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.61l4 3.11c.94-2.84 3.59-4.95 6.71-4.95z"
    />
  </svg>
);

export const GoogleDriveBar: React.FC<GoogleDriveBarProps> = ({
  roleContext,
  employeeName,
  onToast,
  onConnectionChange,
}) => {
  const [driveState, setDriveState] = useState<DriveConnectionState>(() => getDriveConnectionState());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const unsub = subscribeDriveConnection((next) => {
      setDriveState(next);
      onConnectionChange?.(next);
    });
    return unsub;
  }, [onConnectionChange]);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const next = await signInWithGoogleDrive();
      onToast(`Connected Google Drive${next.email ? ` (${next.email})` : ''}. Uploads & folders will sync directly.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Drive sign-in was cancelled.';
      onToast(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    try {
      await signOutGoogleDrive();
      onToast('Disconnected Google Drive session.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Google Drive Storage Connection"
      className="studio-card flex flex-col gap-3 rounded-2xl px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
            driveState.connected
              ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700'
              : 'border-neutral-200/80 bg-[#F8F8FA] text-[#E10613]'
          }`}
        >
          {driveState.connected ? <CheckCircle2 className="h-4 w-4" /> : <HardDrive className="h-4 w-4" />}
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span className="font-display font-bold text-neutral-950">Google Drive File Storage</span>
            <span aria-hidden="true" className="text-neutral-300">
              ·
            </span>
            <span
              className={`font-semibold ${
                driveState.connected ? 'text-emerald-700' : 'text-neutral-500'
              }`}
            >
              {driveState.connected
                ? `Connected${driveState.email ? ` (${driveState.email})` : ''}`
                : 'Not Connected'}
            </span>
          </div>

          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
            <FolderKanban className="h-3 w-3 shrink-0 text-neutral-400" />
            <span>
              {roleContext === 'admin'
                ? 'Saves employee documents directly inside each <Project Name> folder in your shared Drive & previews files inside the app.'
                : `Unlimited multi-file uploads (images, ZIP, PDF, DOC, Excel, all formats) saved directly into each project's Drive folder${employeeName ? ` · Signed in as ${employeeName}` : ''}.`}
            </span>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {driveState.connected ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleDisconnect}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-800 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Disconnect Drive</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={handleConnect}
            className="inline-flex min-h-[38px] items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-900 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-neutral-900 hover:bg-neutral-50 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <GoogleGLogo className="h-4 w-4 shrink-0" />
            <span>{busy ? 'Connecting...' : 'Sign in with Google'}</span>
          </button>
        )}
      </div>
    </section>
  );
};
