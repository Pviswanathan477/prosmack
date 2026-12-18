import { useMemo, useState } from 'react';
import { Gift, Snowflake, TreePine, X } from 'lucide-react';
import { cx } from '../lib/format';
import { festiveMessage, useSnow } from '../lib/festive';

/** Gentle falling snow over the page. Hidden for people who prefer reduced motion. */
export function Snowfall({ count = 42, contained = false }: { count?: number; contained?: boolean }) {
  const flakes = useMemo(() => Array.from({ length: count }, (_, i) => ({
    left: Math.random() * 100,
    size: 4 + Math.random() * 7,
    dur: 9 + Math.random() * 12,
    delay: -Math.random() * 20,
    drift: (Math.random() * 2 - 1) * 40,
    opacity: 0.35 + Math.random() * 0.5,
    key: i,
  })), [count]);
  return (
    <div aria-hidden className={cx('psk-snow pointer-events-none inset-0 overflow-hidden', contained ? 'absolute' : 'fixed z-[35]')}>
      {flakes.map((f) => (
        <span key={f.key} className="psk-flake" style={{
          left: `${f.left}%`, width: f.size, height: f.size, opacity: f.opacity,
          animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, ['--drift' as string]: `${f.drift}px`,
        }} />
      ))}
    </div>
  );
}

/** A string of twinkling fairy lights. */
export function Lights({ className, count = 18 }: { className?: string; count?: number }) {
  const colours = ['#E10613', '#F5B700', '#16A34A', '#38BDF8'];
  return (
    <div aria-hidden className={cx('psk-lights pointer-events-none flex items-start justify-between', className)}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="psk-bulb" style={{ background: colours[i % colours.length], color: colours[i % colours.length], animationDelay: `${(i % 4) * 0.4}s` }} />
      ))}
    </div>
  );
}

/** Small Santa hat to sit on the corner of the logo. */
export function SantaHat({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 56" className={cx('pointer-events-none', className)}>
      <path d="M8 44 C14 18 30 4 48 8 C58 10 60 24 56 32 L52 28 C50 20 44 18 40 22 C34 28 34 38 36 44 Z" fill="#E10613" />
      <path d="M6 42 Q32 34 40 44 Q40 52 34 54 Q20 50 6 54 Q2 48 6 42 Z" fill="#fff" />
      <circle cx="56" cy="34" r="7" fill="#fff" />
    </svg>
  );
}

/** Header button that turns the snowfall on or off for this device. */
export function SnowToggle() {
  const [on, setOn] = useSnow();
  return (
    <button onClick={() => setOn(!on)} title={on ? 'Stop the snow' : 'Let it snow'} aria-label={on ? 'Turn snowfall off' : 'Turn snowfall on'} aria-pressed={on}
      className={cx('inline-flex h-11 w-11 items-center justify-center rounded-xl transition hover:bg-black/5', on ? 'text-sky-500' : 'text-obsidian/40')}>
      <Snowflake className="h-5 w-5" />
    </button>
  );
}

/** Snow that respects the header toggle. */
export function SeasonalSnow() {
  const [on] = useSnow();
  return on ? <Snowfall /> : null;
}

/** Festive greeting card at the top of the dashboard. Can be hidden for the day. */
export function ChristmasBanner({ name }: { name: string }) {
  const key = `psk_xmas_banner_${new Date().toDateString()}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  if (hidden) return null;
  const { title, sub } = festiveMessage();
  const first = name.split(' ')[0];
  return (
    <div className="relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br from-[#7A0A10] via-crimson-700 to-pine p-5 text-white shadow-card sm:p-6">
      <Lights className="absolute inset-x-4 top-0" count={22} />
      <Snowfall count={14} contained />
      <div className="pointer-events-none absolute -bottom-10 -right-6 text-white/10"><TreePine className="h-44 w-44" /></div>
      <div className="relative flex items-start gap-4 pt-2">
        <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 sm:flex"><Gift className="h-6 w-6 text-gold" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-bold uppercase tracking-[.25em] text-gold">Merry Christmas, {first} 🎄</p>
          <h2 className="mt-1 font-serif text-2xl font-bold sm:text-3xl">{title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-white/75">{sub}</p>
        </div>
        <button onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } setHidden(true); }}
          aria-label="Hide for today" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white/60 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
