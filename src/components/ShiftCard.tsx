import { useEffect, useState } from 'react';
import { Building2, Clock, Home, Lock, LogIn, LogOut, MapPin, Timer } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { cx, fmtTime, minutesToHM } from '../lib/format';
import { Button, Card } from './ui';
import type { ShiftMode } from '../../shared/types';

const MODES: { v: ShiftMode; label: string; icon: typeof Home }[] = [
  { v: 'office', label: 'Office', icon: Building2 },
  { v: 'remote', label: 'Remote', icon: Home },
  { v: 'field', label: 'Field', icon: MapPin },
];

export function ShiftCard({ onChange }: { onChange?: () => void }) {
  const toast = useToast();
  const [state, setState] = useState<{ open: { mode: ShiftMode; loginAt: string } | null; todayMinutes: number;
    controls?: { autoOff: boolean; cutoffLabel: string; loginBlocked: string | null } } | null>(null);
  const [mode, setMode] = useState<ShiftMode>('office');
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  const load = () => api('/attendance/current').then(setState).catch(() => setState({ open: null, todayMinutes: 0 }));
  useEffect(() => {
    void load();
    const id = setInterval(() => tick((t) => t + 1), 30_000);
    const poll = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 120_000);
    return () => { clearInterval(id); clearInterval(poll); };
  }, []);

  const act = async (kind: 'login' | 'logoff') => {
    setBusy(true);
    try {
      const r = await api<any>(`/attendance/${kind}`, { body: kind === 'login' ? { mode } : {} });
      toast.success(kind === 'login' ? `Shift started (${mode})` : `Shift ended · ${minutesToHM(r.durationMinutes)}`);
      await load(); onChange?.();
    } catch (e) { toast.fromError(e, 'Shift update failed'); await load(); } finally { setBusy(false); }
  };

  const live = state?.open ? Math.max(0, Math.floor((Date.now() - new Date(state.open.loginAt).getTime()) / 60000)) : 0;
  return (
    <Card className={cx('overflow-hidden', state?.open && 'ring-2 ring-emerald-500/30')}>
      <div className="flex items-center justify-between gap-3 px-5 pt-5">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-obsidian/50">Shift</p>
          <p className="mt-1 font-serif text-2xl font-bold">{state?.open ? <span className="text-emerald-600">On shift</span> : 'Off shift'}</p>
        </div>
        <div className="text-right">
          <p className="flex items-center justify-end gap-1 text-xs text-obsidian/50"><Timer className="h-3.5 w-3.5" /> Today</p>
          <p className="font-serif text-2xl font-bold">{minutesToHM(state?.todayMinutes ?? 0)}</p>
        </div>
      </div>
      <div className="p-5">
        {state?.open ? (
          <div className="space-y-3">
            <p className="text-sm text-obsidian/60">Logged in at <b className="text-obsidian">{fmtTime(state.open.loginAt)}</b> · <span className="capitalize">{state.open.mode}</span> · {minutesToHM(live)} elapsed</p>
            <Button variant="dark" className="w-full" loading={busy} icon={<LogOut className="h-4 w-4" />} onClick={() => act('logoff')}>Shift Logoff</Button>
            {state.controls?.autoOff && <p className="flex items-center gap-1.5 text-xs text-obsidian/50"><Clock className="h-3.5 w-3.5" /> Ends automatically at {state.controls.cutoffLabel}</p>}
          </div>
        ) : state?.controls?.loginBlocked ? (
          <div className="flex items-start gap-3 rounded-xl bg-gallery p-4 text-sm text-obsidian/70">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-obsidian/50" />
            <p>{state.controls.loginBlocked}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {MODES.map((m) => (
                <button key={m.v} onClick={() => setMode(m.v)} className={cx('flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-xl border text-xs font-semibold transition',
                  mode === m.v ? 'border-obsidian bg-obsidian text-white' : 'border-black/10 bg-white text-obsidian/60 hover:border-black/30')}>
                  <m.icon className="h-4 w-4" />{m.label}
                </button>
              ))}
            </div>
            <Button className="w-full" loading={busy} icon={<LogIn className="h-4 w-4" />} onClick={() => act('login')}>Shift Login</Button>
          </div>
        )}
      </div>
    </Card>
  );
}
