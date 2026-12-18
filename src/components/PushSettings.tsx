import { useEffect, useState } from 'react';
import { BellRing, BriefcaseBusiness, Clapperboard, FileClock, Newspaper, Send, Smartphone } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { cx } from '../lib/format';
import { currentSubscription, disablePush, enablePush, isIOS, pushSupport, type PushConfig, type PushPrefs } from '../lib/push';
import { Button, Card, CardHeader, Toggle } from './ui';

const CATS: { key: keyof PushPrefs; label: string; hint: string; icon: typeof BellRing }[] = [
  { key: 'work', label: 'Work', hint: 'Tasks assigned, reviews, corrections, schedules, team availability', icon: BriefcaseBusiness },
  { key: 'reports', label: '12 PM reports', hint: 'Report reminders and report submissions', icon: FileClock },
  { key: 'news', label: 'News keyword alerts', hint: 'Breaking headlines for keywords you follow (checked every 15 min)', icon: Newspaper },
  { key: 'fun', label: 'Comedy breaks', hint: 'A movie or meme dialogue at 10 AM, 12 PM, 3 PM and 6 PM (also in the bell)', icon: Clapperboard },
];

/** Turn device notifications on/off and pick categories. `compact` hides the category list. */
export function PushSettings({ compact = false }: { compact?: boolean }) {
  const toast = useToast();
  const [cfg, setCfg] = useState<PushConfig | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const support = pushSupport();
  const blocked = support === 'ok' && Notification.permission === 'denied';

  const load = async () => {
    try {
      const [c, sub] = await Promise.all([api<PushConfig>('/push/config'), currentSubscription()]);
      setCfg(c); setOn(!!sub && Notification.permission === 'granted');
    } catch { setCfg(null); }
  };
  useEffect(() => {
    void load();
    if (!compact && window.location.hash === '#notifications') {
      setTimeout(() => document.getElementById('notifications')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    }
  }, []);

  const turnOn = async () => {
    if (!cfg?.publicKey) return;
    setBusy(true);
    try {
      await enablePush(cfg.publicKey);
      setOn(true);
      await api('/push/test', { body: {} }).catch(() => {});
      toast.success('Notifications on', 'You’ll get alerts on this device even when the app is closed.');
      await load();
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };
  const turnOff = async () => {
    setBusy(true);
    try { await disablePush(); setOn(false); toast.success('Notifications off for this device'); await load(); }
    catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true);
    try { await api('/push/test', { body: {} }); toast.success('Test sent', 'Check your notifications.'); }
    catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };
  const setPref = async (key: keyof PushPrefs, v: boolean) => {
    if (!cfg) return;
    setCfg({ ...cfg, prefs: { ...cfg.prefs, [key]: v } });
    try { const r = await api<{ prefs: PushPrefs }>('/push/prefs', { method: 'PUT', body: { [key]: v } }); setCfg((c) => c && { ...c, prefs: r.prefs }); }
    catch (e) { toast.fromError(e); void load(); }
  };

  let note: string | null = null;
  if (cfg && !cfg.enabled) note = 'Device notifications aren’t set up on the server yet. An administrator needs to add the VAPID keys in Vercel.';
  else if (support === 'ios-install') note = 'On iPhone/iPad: tap Share → “Add to Home Screen”, open Prosmack from the Home Screen, then turn notifications on.';
  else if (support === 'unsupported') note = isIOS() ? 'Update to iOS 16.4 or later to get notifications.' : 'This browser doesn’t support notifications. Try Chrome, Edge, Firefox or Safari.';
  else if (blocked) note = 'Notifications are blocked for this site. Allow them in your browser’s site settings (or phone Settings → Notifications), then reload.';

  return (
    <Card id="notifications">
      <CardHeader title="Phone & PC notifications" subtitle="Alerts arrive even when Prosmack is closed" icon={<BellRing className="h-4 w-4" />} />
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className={cx('flex h-10 w-10 items-center justify-center rounded-xl', on ? 'bg-emerald-50 text-emerald-600' : 'bg-gallery text-obsidian/50')}><Smartphone className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{on ? 'On for this device' : 'Off for this device'}</p>
            <p className="text-xs text-obsidian/50">{cfg ? `${cfg.devices} device${cfg.devices === 1 ? '' : 's'} registered on your account` : 'Checking…'}</p>
          </div>
          {on ? (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" loading={busy} icon={<Send className="h-4 w-4" />} onClick={test}>Test</Button>
              <Button variant="ghost" size="sm" disabled={busy} onClick={turnOff}>Turn off</Button>
            </div>
          ) : (
            <Button loading={busy} disabled={!cfg?.enabled || support !== 'ok' || blocked} icon={<BellRing className="h-4 w-4" />} onClick={turnOn}>Turn on</Button>
          )}
        </div>
        {note && <p className="rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">{note}</p>}
        {!compact && cfg && (
          <div className="divide-y divide-black/[.06] rounded-2xl ring-1 ring-black/[.06]">
            {CATS.map(({ key, label, hint, icon: I }) => (
              <div key={key} className="flex items-center gap-3 px-4 py-2">
                <I className="h-4 w-4 shrink-0 text-crimson" />
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{label}</p><p className="text-xs text-obsidian/50">{hint}</p></div>
                <Toggle checked={cfg.prefs[key]} onChange={(v) => setPref(key, v)} label={`${label} notifications`} />
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
