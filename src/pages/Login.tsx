import { useState } from 'react';
import { Eye, EyeOff, Lock, LogIn, Newspaper, ShieldCheck, Sparkles, User } from 'lucide-react';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import { useAuth } from '../lib/auth';
import { Logo } from '../components/Layout';
import { Button } from '../components/ui';
import { FestiveEffects, Lights } from '../components/Festive';
import { FestiveBurst } from '../components/FestiveBurst';
import { FestiveScene } from '../components/FestiveScenes';
import { currentFestival, festivalHello, LOOKS } from '../lib/festive';
import type { FeatureFlags, PublicUser } from '../../shared/types';

export default function Login() {
  const { setSession } = useAuth();
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fest = currentFestival();
  const look = fest ? LOOKS[fest.style] : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      const r = await api<{ user: PublicUser; features: FeatureFlags }>('/auth/login', { body: { loginId: loginId.trim(), password } });
      setSession(r.user, r.features);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="grid min-h-screen bg-white lg:grid-cols-[1.1fr_1fr]">
      {/* Editorial panel */}
      {fest && <FestiveEffects festival={fest} />}
      {fest && <FestiveBurst festival={fest} />}
      <section className={cx('relative hidden overflow-hidden p-12 text-white lg:flex lg:flex-col', look ? cx('bg-gradient-to-br', look.panel) : 'bg-obsidian')}>
        {look && <Lights look={look} className="absolute inset-x-6 top-0" count={26} />}
        <div className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-crimson/25 blur-[120px]" />
        {look && <div className={cx('pointer-events-none absolute -bottom-40 -left-40 h-[460px] w-[460px] rounded-full blur-[120px]', look.glow)} />}
        <div className="pointer-events-none absolute inset-0 opacity-[.06]" style={{ backgroundImage: 'linear-gradient(#fff 1px,transparent 1px),linear-gradient(90deg,#fff 1px,transparent 1px)', backgroundSize: '48px 48px' }} />
        <Logo light className="relative h-14" />
        {fest && <FestiveScene style={fest.style} className="absolute right-10 top-20 h-[220px] w-[275px]" />}
        <div className="relative mt-auto max-w-xl">
          <p className={cx('mb-4 text-[11px] font-bold uppercase tracking-[.3em]', look ? look.accent : 'text-crimson')}>{fest && look ? `${look.emoji} ${fest.name} greetings · Office CRM` : 'Office CRM · Intelligence Newsroom'}</p>
          <h1 className="font-serif text-5xl font-bold leading-[1.05]">{look ? <>{look.headline[0]}<br />{look.headline[1]}</> : <>Run the office.<br />Read the room.</>}</h1>
          <p className="mt-5 text-lg leading-relaxed text-white/60">Tasks, shifts, schedules and 12 PM reports alongside a bilingual newsroom that tells you why the news matters to your business.</p>
          <div className="mt-10 grid grid-cols-3 gap-4">
            {[{ i: ShieldCheck, t: 'Role-based access' }, { i: Newspaper, t: '6 live news desks' }, { i: Sparkles, t: 'AI Copilot' }].map(({ i: I, t }) => (
              <div key={t} className="rounded-2xl border border-white/10 bg-white/[.04] p-4">
                <I className="h-5 w-5 text-crimson" /><p className="mt-3 text-sm font-semibold">{t}</p>
              </div>
            ))}
          </div>
        </div>
        <p className="relative mt-12 text-xs text-white/30">© {new Date().getFullYear()} Prosmack</p>
      </section>

      {/* Form */}
      <section className="flex flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 lg:hidden"><Logo className="h-12" /></div>
          <p className="text-[11px] font-bold uppercase tracking-[.25em] text-crimson">{fest && look ? `${festivalHello(fest)} & welcome back ${look.emoji}` : 'Welcome back'}</p>
          <h2 className="mt-2 font-serif text-3xl font-bold text-obsidian">Sign in to Prosmack</h2>
          <p className="mt-2 text-sm text-obsidian/55">One sign-in for Developers, Admins and Employees — you'll be routed to your workspace automatically.</p>
          <form onSubmit={submit} className="mt-8 space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-obsidian/60">Login ID</span>
              <div className="relative">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-obsidian/35" />
                <input autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} value={loginId} onChange={(e) => setLoginId(e.target.value)} required placeholder="name@prosmack"
                  className="min-h-[48px] w-full rounded-xl border border-black/10 pl-10 pr-3 text-[15px] focus:border-obsidian focus:outline-none focus:ring-4 focus:ring-obsidian/5" />
              </div>
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-obsidian/60">Password</span>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-obsidian/35" />
                <input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="••••••••"
                  className="min-h-[48px] w-full rounded-xl border border-black/10 pl-10 pr-12 text-[15px] focus:border-obsidian focus:outline-none focus:ring-4 focus:ring-obsidian/5" />
                <button type="button" onClick={() => setShow((s) => !s)} className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-obsidian/40 hover:text-obsidian" aria-label={show ? 'Hide password' : 'Show password'}>
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </label>
            {err && <p role="alert" className="rounded-xl bg-crimson-50 px-3.5 py-2.5 text-sm font-medium text-crimson">{err}</p>}
            <Button type="submit" loading={busy} className="w-full !min-h-[48px]" icon={<LogIn className="h-4 w-4" />}>Sign in</Button>
          </form>
          <p className="mt-8 text-center text-xs text-obsidian/40">Protected by encrypted, HttpOnly sessions. Forgot your password? Ask your Admin or Developer to reset it.</p>
        </div>
      </section>
    </div>
  );
}
