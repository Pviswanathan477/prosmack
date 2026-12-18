import { useMemo, useState } from 'react';
import { Gift, PartyPopper, Snowflake, Sparkles, X } from 'lucide-react';
import { cx } from '../lib/format';
import { festiveMessage, LOOKS, useEffectsOn, type FestivalLook } from '../lib/festive';
import type { FestivalWindow } from '../../shared/festivals';

/** Gentle falling snow, petals, confetti or sparks. Hidden for people who prefer reduced motion. */
export function Particles({ look, count = 42, contained = false }: { look: FestivalLook; count?: number; contained?: boolean }) {
  const items = useMemo(() => Array.from({ length: count }, (_, i) => ({
    left: Math.random() * 100,
    size: 4 + Math.random() * 7,
    dur: 9 + Math.random() * 12,
    delay: -Math.random() * 20,
    drift: (Math.random() * 2 - 1) * 40,
    opacity: 0.35 + Math.random() * 0.5,
    colour: look.colours[i % look.colours.length],
    key: i,
  })), [count, look]);
  const kind = look.particles;
  return (
    <div aria-hidden className={cx('psk-fx pointer-events-none inset-0 overflow-hidden', contained ? 'absolute' : 'fixed z-[35]')}>
      {items.map((f) => (
        <span key={f.key} className={cx('psk-flake', `psk-${kind}`)} style={{
          left: `${f.left}%`,
          width: kind === 'confetti' ? f.size * 0.7 : kind === 'petals' ? f.size * 1.3 : f.size,
          height: kind === 'confetti' ? f.size * 1.4 : kind === 'sparks' ? f.size * 0.6 : f.size,
          opacity: f.opacity,
          background: kind === 'snow' ? '#fff' : f.colour,
          color: f.colour,
          animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, ['--drift' as string]: `${f.drift}px`,
        }} />
      ))}
    </div>
  );
}

/** A string of twinkling lights in the festival's colours. */
export function Lights({ look, className, count = 18 }: { look: FestivalLook; className?: string; count?: number }) {
  return (
    <div aria-hidden className={cx('psk-lights pointer-events-none flex items-start justify-between', className)}>
      {Array.from({ length: count }, (_, i) => {
        const c = look.colours[i % look.colours.length];
        return <span key={i} className="psk-bulb" style={{ background: c, color: c, animationDelay: `${(i % 4) * 0.4}s` }} />;
      })}
    </div>
  );
}

/** Small Santa hat for the logo (Christmas only). */
export function SantaHat({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 56" className={cx('pointer-events-none', className)}>
      <path d="M8 44 C14 18 30 4 48 8 C58 10 60 24 56 32 L52 28 C50 20 44 18 40 22 C34 28 34 38 36 44 Z" fill="#E10613" />
      <path d="M6 42 Q32 34 40 44 Q40 52 34 54 Q20 50 6 54 Q2 48 6 42 Z" fill="#fff" />
      <circle cx="56" cy="34" r="7" fill="#fff" />
    </svg>
  );
}

/** Header button that turns the falling effects on or off for this device. */
export function EffectsToggle({ festival }: { festival: FestivalWindow }) {
  const [on, setOn] = useEffectsOn();
  const kind = LOOKS[festival.style].particles;
  const Icon = kind === 'snow' ? Snowflake : kind === 'confetti' ? PartyPopper : Sparkles;
  const what = kind === 'snow' ? 'snowfall' : kind === 'petals' ? 'flower petals' : kind;
  return (
    <button onClick={() => setOn(!on)} title={on ? `Stop the ${what}` : `Turn on ${what}`} aria-label={on ? `Turn ${what} off` : `Turn ${what} on`} aria-pressed={on}
      className={cx('inline-flex h-11 w-11 items-center justify-center rounded-xl transition hover:bg-black/5', on ? (kind === 'snow' ? 'text-sky-500' : 'text-amber-500') : 'text-obsidian/40')}>
      <Icon className="h-5 w-5" />
    </button>
  );
}

/** Page-wide falling effect that respects the header toggle. */
export function FestiveEffects({ festival }: { festival: FestivalWindow }) {
  const [on] = useEffectsOn();
  return on ? <Particles look={LOOKS[festival.style]} /> : null;
}

/** Greeting card at the top of the dashboard. Can be hidden for the day. */
export function FestiveBanner({ festival, name }: { festival: FestivalWindow; name: string }) {
  const key = `psk_fest_banner_${festival.style}_${new Date().toDateString()}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  if (hidden) return null;
  const look = LOOKS[festival.style];
  const { title, sub } = festiveMessage(festival);
  const first = name.split(' ')[0];
  return (
    <div className={cx('relative mb-6 overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-card sm:p-6', look.banner)}>
      <Lights look={look} className="absolute inset-x-4 top-0" count={22} />
      <Particles look={look} count={14} contained />
      <div aria-hidden className="pointer-events-none absolute -bottom-6 right-4 select-none text-[120px] leading-none opacity-20">{look.emoji}</div>
      <div className="relative flex items-start gap-4 pt-2">
        <span className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/15 sm:flex"><Gift className={cx('h-6 w-6', look.accent)} /></span>
        <div className="min-w-0 flex-1">
          <p className={cx('text-[11px] font-bold uppercase tracking-[.25em]', look.accent)}>
            {festival.name}{festival.tamil ? ` · ${festival.tamil}` : ''} · {first} {look.emoji}
          </p>
          <h2 className="mt-1 font-serif text-2xl font-bold sm:text-3xl">{title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-white/80">{sub}</p>
        </div>
        <button onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } setHidden(true); }}
          aria-label="Hide for today" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white/60 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
