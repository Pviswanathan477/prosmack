import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, HardDrive, LogOut } from 'lucide-react';
import { connectDrive, disconnectDrive, driveConfigured, isDriveConnected, isInAppBrowser } from '../lib/drive';
import { useToast } from '../lib/toast';
import { Button } from './ui';

export function useDriveConnected() {
  const [c, setC] = useState(isDriveConnected());
  useEffect(() => {
    const on = () => setC(isDriveConnected());
    window.addEventListener('prosmack:drive', on);
    const id = setInterval(on, 30_000);
    return () => { window.removeEventListener('prosmack:drive', on); clearInterval(id); };
  }, []);
  return c;
}

export function InAppBrowserWarning() {
  if (!isInAppBrowser()) return null;
  return (
    <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
      <div>
        <p className="font-semibold">You're inside an in-app browser (WhatsApp / Instagram / Facebook).</p>
        <p className="mt-0.5 text-amber-800/80">Google blocks sign-in here. Tap ⋮ or the share icon and choose <b>Open in Chrome</b> / <b>Open in Safari</b> to connect Google Drive.</p>
      </div>
    </div>
  );
}

export function DriveConnectButton({ compact }: { compact?: boolean }) {
  const connected = useDriveConnected();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!driveConfigured()) return compact ? null : <p className="text-xs text-obsidian/45">Google Drive isn't configured (VITE_GOOGLE_CLIENT_ID).</p>;
  if (connected) {
    return (
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Drive connected</span>
        {!compact && <Button size="sm" variant="ghost" icon={<LogOut className="h-4 w-4" />} onClick={disconnectDrive}>Disconnect</Button>}
      </div>
    );
  }
  return (
    <Button size="sm" variant="outline" loading={busy} disabled={isInAppBrowser()} icon={<HardDrive className="h-4 w-4" />}
      onClick={async () => { setBusy(true); try { await connectDrive(); toast.success('Google Drive connected'); } catch (e) { toast.fromError(e, 'Drive connection failed'); } finally { setBusy(false); } }}>
      Sign in with Google
    </Button>
  );
}
