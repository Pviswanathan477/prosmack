import { useEffect, useState } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { fmtTime, minutesToHM } from '../lib/format';
import { Badge, Button, Card, CardHeader, Input, Toggle } from './ui';
import type { ShiftControls as Controls, ShiftMode } from '../../shared/types';

interface OpenShift { id: string; userId: string; userName: string; mode: ShiftMode; loginAt: string }
const MODE_TONE = { office: 'dark', remote: 'blue', field: 'amber' } as const;

/** Admin-only: turn the employee Shift Login button on/off, set the daily auto-off, end open shifts. */
export function ShiftControls({ onChange }: { onChange?: () => void }) {
  const toast = useToast();
  const [settings, setSettings] = useState<Controls | null>(null);
  const [open, setOpen] = useState<OpenShift[]>([]);
  const [cutoff, setCutoff] = useState('18:00');
  const [busy, setBusy] = useState<string | null>(null);

  const load = async () => {
    try {
      const r = await api<{ settings: Controls; open: OpenShift[] }>('/attendance/controls');
      setSettings(r.settings); setCutoff(r.settings.cutoff); setOpen(r.open);
    } catch (e) { toast.fromError(e, 'Could not load shift controls'); }
  };
  useEffect(() => {
    void load();
    const id = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 60_000);
    return () => clearInterval(id);
  }, []);

  const save = async (patch: Partial<Controls>, key: string) => {
    setBusy(key);
    try {
      const r = await api<{ settings: Controls; closed: number }>('/attendance/controls', { method: 'PUT', body: patch });
      setSettings(r.settings); setCutoff(r.settings.cutoff);
      toast.success(r.closed ? `Saved · ${r.closed} shift${r.closed === 1 ? '' : 's'} auto-ended` : 'Shift settings saved');
      await load(); onChange?.();
    } catch (e) { toast.fromError(e, 'Could not save'); } finally { setBusy(null); }
  };

  const end = async (body: { id?: string; all?: boolean }, key: string) => {
    if (body.all && !confirm(`End all ${open.length} open shift${open.length === 1 ? '' : 's'} now?`)) return;
    setBusy(key);
    try {
      const r = await api<{ ended: number }>('/attendance/end-shift', { body });
      toast.success(`Ended ${r.ended} shift${r.ended === 1 ? '' : 's'}`);
      await load(); onChange?.();
    } catch (e) { toast.fromError(e, 'Could not end shift'); } finally { setBusy(null); }
  };

  if (!settings) return null;
  return (
    <Card>
      <CardHeader title="Shift controls" subtitle="Admin" icon={<ShieldCheck className="h-4 w-4 text-crimson" />} />
      <div className="divide-y divide-black/[.06]">
        <div className="flex items-center justify-between gap-3 px-5 py-3">
          <div>
            <p className="text-sm font-semibold">Shift Login button</p>
            <p className="text-xs text-obsidian/55">{settings.loginEnabled ? 'Employees can start shifts' : 'Turned off for all employees'}</p>
          </div>
          <Toggle label="Shift Login button" checked={settings.loginEnabled} disabled={busy === 'login'} onChange={(v) => save({ loginEnabled: v }, 'login')} />
        </div>
        <div className="space-y-3 px-5 py-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Auto-off at {settings.cutoffLabel}</p>
              <p className="text-xs text-obsidian/55">{settings.autoOff ? 'Open shifts end and login closes daily' : 'Off: shifts stay open until logged off'}</p>
            </div>
            <Toggle label="Daily auto-off" checked={settings.autoOff} disabled={busy === 'auto'} onChange={(v) => save({ autoOff: v }, 'auto')} />
          </div>
          {settings.autoOff && (
            <div className="flex items-center gap-2">
              <Input type="time" value={cutoff} onChange={(e) => setCutoff(e.target.value)} className="flex-1" aria-label="Auto-off time" />
              <Button variant="outline" size="sm" loading={busy === 'cutoff'} disabled={cutoff === settings.cutoff || !cutoff} onClick={() => save({ cutoff }, 'cutoff')}>Save time</Button>
            </div>
          )}
        </div>
        <div className="px-5 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-semibold">On shift now <span className="font-normal text-obsidian/50">({open.length})</span></p>
            {open.length > 1 && <Button variant="outline" size="sm" loading={busy === 'all'} onClick={() => end({ all: true }, 'all')}>End all</Button>}
          </div>
          {open.length === 0 ? <p className="py-2 text-xs text-obsidian/50">Nobody is on shift.</p> : (
            <ul className="divide-y divide-black/[.05]">
              {open.map((s) => (
                <li key={s.id} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{s.userName}</p>
                    <p className="text-xs text-obsidian/55">since {fmtTime(s.loginAt)} · {minutesToHM(Math.max(0, Math.floor((Date.now() - new Date(s.loginAt).getTime()) / 60000)))}</p>
                  </div>
                  <Badge tone={MODE_TONE[s.mode]}>{s.mode}</Badge>
                  <Button variant="dark" size="sm" loading={busy === s.id} icon={<LogOut className="h-3.5 w-3.5" />} onClick={() => end({ id: s.id }, s.id)}>End</Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Card>
  );
}
