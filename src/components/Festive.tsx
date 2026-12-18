import { useEffect, useMemo, useState } from 'react';
import { PartyPopper, Snowflake, Sparkles, X } from 'lucide-react';
import { celebrateShow } from './FestiveBurst';
import { FestiveScene, Sleigh } from './FestiveScenes';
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

/** Greeting card at the top of the dashboard, with an animated scene. Can be hidden for the day. */
export function FestiveBanner({ festival, name }: { festival: FestivalWindow; name: string }) {
  const day = new Date().toDateString();
  const key = `psk_fest_banner_${festival.style}_${day}`;
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  const [fx] = useEffectsOn();
  // A celebration show the first time someone opens the dashboard each festival day.
  useEffect(() => {
    if (hidden || !fx) return;
    const showKey = `psk_fest_show_${festival.style}_${day}`;
    try { if (localStorage.getItem(showKey)) return; localStorage.setItem(showKey, '1'); } catch { return; }
    const t = setTimeout(celebrateShow, 600);
    return () => clearTimeout(t);
  }, [hidden, fx, festival.style, day]);
  if (hidden) return null;
  const look = LOOKS[festival.style];
  const { title, sub } = festiveMessage(festival);
  const first = name.split(' ')[0];
  return (
    <div className={cx('relative mb-6 min-h-[168px] overflow-hidden rounded-3xl bg-gradient-to-br p-5 text-white shadow-card sm:p-6', look.banner)}>
      <Lights look={look} className="absolute inset-x-4 top-0" count={22} />
      <Particles look={look} count={14} contained />
      {festival.style === 'christmas' && <Sleigh />}
      <FestiveScene style={festival.style} className="absolute bottom-0 right-2 h-[120px] w-[150px] opacity-60 sm:right-10 sm:h-[160px] sm:w-[200px] sm:opacity-100" />
      <div className="relative flex items-start gap-4 pt-2 sm:pr-56">
        <div className="min-w-0 flex-1">
          <p className={cx('psk-pop text-[11px] font-bold uppercase tracking-[.25em]', look.accent)}>
            {festival.name}{festival.tamil ? ` · ${festival.tamil}` : ''} · {first} {look.emoji}
          </p>
          <h2 className="psk-pop mt-1 font-serif text-2xl font-bold sm:text-3xl" style={{ animationDelay: '.1s' }}>{title}</h2>
          <p className="psk-pop mt-1 max-w-xl text-sm text-white/80" style={{ animationDelay: '.2s' }}>{sub}</p>
          <button onClick={celebrateShow} className="psk-pop mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-full bg-white/15 px-4 text-sm font-semibold ring-1 ring-white/25 backdrop-blur transition hover:scale-105 hover:bg-white/25 active:scale-95" style={{ animationDelay: '.3s' }}>
            <PartyPopper className="h-4 w-4" /> Celebrate
          </button>
        </div>
        <button onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } setHidden(true); }}
          aria-label="Hide for today" className="absolute right-0 top-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white/60 hover:bg-white/10 hover:text-white">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
