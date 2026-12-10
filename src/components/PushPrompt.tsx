import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, X } from 'lucide-react';
import { api } from '../lib/api';
import { currentSubscription, pushSupport } from '../lib/push';

const KEY = 'psk_push_prompt_dismissed';

/** One-line nudge to turn on device notifications, until the user does it or dismisses it. */
export function PushPrompt() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let alive = true;
    (async () => {
      try { if (localStorage.getItem(KEY)) return; } catch { /* ignore */ }
      const support = pushSupport();
      if (support === 'unsupported') return;
      if (support === 'ok' && Notification.permission === 'denied') return;
      const cfg = await api<{ enabled: boolean }>('/push/config').catch(() => null);
      if (!cfg?.enabled) return;
      const sub = await currentSubscription().catch(() => null);
      if (alive && !(sub && Notification.permission === 'granted')) setShow(true);
    })();
    return () => { alive = false; };
  }, []);
  if (!show) return null;
  const dismiss = () => { try { localStorage.setItem(KEY, '1'); } catch { /* ignore */ } setShow(false); };
  return (
    <div className="mb-5 flex items-center gap-3 rounded-2xl bg-obsidian p-3 pl-4 text-white">
      <BellRing className="h-5 w-5 shrink-0 text-crimson" />
      <p className="min-w-0 flex-1 text-sm">Get task, 12 PM report and news alerts on this {/Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'phone' : 'computer'}.</p>
      <Link to="/account#notifications" onClick={() => setShow(false)} className="flex min-h-[40px] items-center rounded-xl bg-crimson px-3 text-sm font-semibold hover:bg-crimson-600">Turn on</Link>
      <button onClick={dismiss} aria-label="Dismiss" className="flex h-10 w-10 items-center justify-center rounded-xl text-white/60 hover:bg-white/10"><X className="h-4 w-4" /></button>
    </div>
  );
}
