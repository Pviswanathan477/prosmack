import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink, HardDrive, Unplug } from 'lucide-react';
import { connectCompanyDrive, disconnectCompanyDrive, getDriveStatus, type DriveStatus } from '../lib/drive';
import { useUser } from '../lib/auth';
import { useToast } from '../lib/toast';
import { Button } from './ui';

/** Company Drive status, shared across components (refreshes on 'prosmack:drive'). */
export function useDriveStatus() {
  const [s, setS] = useState<DriveStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const load = (fresh = false) => getDriveStatus(fresh).then((v) => alive && setS(v)).catch(() => alive && setS(null));
    void load();
    const on = () => void load(true);
    window.addEventListener('prosmack:drive', on);
    return () => { alive = false; window.removeEventListener('prosmack:drive', on); };
  }, []);
  return s;
}

/** True when uploads to the company Drive will work. */
export function useDriveConnected() {
  const s = useDriveStatus();
  return !!s?.connected && !s.error && s.root.canAdd !== false;
}

/** Shown on pages that upload: tells people where files go, or why they can't yet. */
export function DriveNotice() {
  const s = useDriveStatus();
  const user = useUser();
  if (!s) return null;
  const mgr = user.role !== 'employee';
  if (s.connected && !s.error && s.root.canAdd !== false) return null;
  return (
    <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{s.connected ? 'The company Google Drive needs attention' : 'The company Google Drive isn\'t connected yet'}</p>
        <p className="mt-0.5 text-amber-800/80">
          {s.error ? s.error
            : s.connected && s.root.canAdd === false ? 'The connected Google account can only view the company folder. Reconnect with an account that has Editor access.'
              : mgr ? 'Connect it once and every upload, from every employee, will be saved in the company folder.'
                : 'File uploads will work once an Admin connects the company Drive.'}
        </p>
        {mgr && <div className="mt-3"><DriveConnectButton /></div>}
      </div>
    </div>
  );
}

export function DriveConnectButton({ compact }: { compact?: boolean }) {
  const s = useDriveStatus();
  const user = useUser();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const mgr = user.role !== 'employee';
  if (!s) return null;
  const ok = s.connected && !s.error && s.root.canAdd !== false;

  if (ok) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> {compact ? 'Company Drive' : `Saving to ${s.root.name ?? 'company Drive'}`}
        </span>
        {!compact && mgr && s.email && <span className="text-xs text-obsidian/50">via {s.email}</span>}
        {!compact && mgr && s.root.url && (
          <a href={s.root.url} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-obsidian/60 hover:bg-gallery">
            Open folder <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        {!compact && mgr && (
          <Button size="sm" variant="ghost" loading={busy} icon={<Unplug className="h-4 w-4" />} onClick={async () => {
            if (!confirm('Disconnect the company Google Drive? Uploads will stop until it is connected again.')) return;
            setBusy(true);
            try { await disconnectCompanyDrive(); toast.success('Company Drive disconnected'); } catch (e) { toast.fromError(e); } finally { setBusy(false); }
          }}>Disconnect</Button>
        )}
      </div>
    );
  }
  if (!mgr) return compact ? null : <p className="text-xs text-obsidian/50">Waiting for an Admin to connect the company Drive.</p>;
  if (!s.oauthConfigured) return compact ? null : <p className="text-xs text-obsidian/50">Set GOOGLE_CLIENT_SECRET in Vercel to enable the company Drive.</p>;
  return (
    <Button size="sm" variant="outline" icon={<HardDrive className="h-4 w-4" />} onClick={connectCompanyDrive}>
      {s.connected ? 'Reconnect company Drive' : 'Connect company Drive'}
    </Button>
  );
}
