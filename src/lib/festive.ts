import { useCallback, useEffect, useState } from 'react';
import { festivalOn, FESTIVALS, type FestivalStyle, type FestivalWindow } from '../../shared/festivals';

function localYmd(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Today's festival, or null on normal days (the app then shows its normal theme).
 * `?festival=pongal` (any style) previews a theme; `?festival=none` turns it off.
 */
export function currentFestival(d = new Date()): FestivalWindow | null {
  try {
    const f = new URLSearchParams(window.location.search).get('festival');
    if (f === 'none') return null;
    if (f) return FESTIVALS.find((x) => x.style === f) ?? null;
  } catch { /* ignore */ }
  return festivalOn(localYmd(d));
}

export interface FestivalLook {
  /** Banner background (Tailwind classes). */
  banner: string;
  /** Accent text colour on dark backgrounds. */
  accent: string;
  /** Sidebar / login panel background. */
  panel: string;
  /** Glow blob colour on the login panel. */
  glow: string;
  /** CSS background for the thin ribbon under the header. */
  ribbon: string;
  /** Colours for the string of lights / particles. */
  colours: string[];
  particles: 'snow' | 'confetti' | 'petals' | 'sparks';
  emoji: string;
  headline: [string, string];
}

export const LOOKS: Record<FestivalStyle, FestivalLook> = {
  christmas: {
    banner: 'from-[#7A0A10] via-crimson-700 to-pine', accent: 'text-gold', panel: 'from-obsidian via-obsidian to-[#0B2A1A]', glow: 'bg-pine/50',
    ribbon: 'repeating-linear-gradient(90deg,#E10613 0 14px,#fff 14px 20px,#166534 20px 34px,#fff 34px 40px)',
    colours: ['#E10613', '#F5B700', '#16A34A', '#38BDF8'], particles: 'snow', emoji: '🎄', headline: ['Run the office.', 'Ring the bells.'],
  },
  newyear: {
    banner: 'from-obsidian via-[#2A1050] to-[#5B21B6]', accent: 'text-gold', panel: 'from-obsidian via-obsidian to-[#1E0B3A]', glow: 'bg-violet-600/40',
    ribbon: 'repeating-linear-gradient(90deg,#F5B700 0 12px,#A855F7 12px 24px,#38BDF8 24px 36px,#E10613 36px 48px)',
    colours: ['#F5B700', '#A855F7', '#38BDF8', '#E10613'], particles: 'confetti', emoji: '🎆', headline: ['New year.', 'New wins.'],
  },
  pongal: {
    banner: 'from-[#9A3412] via-[#EA580C] to-[#15803D]', accent: 'text-amber-200', panel: 'from-obsidian via-obsidian to-[#3A1A05]', glow: 'bg-orange-500/40',
    ribbon: 'repeating-linear-gradient(90deg,#EA580C 0 14px,#FACC15 14px 22px,#15803D 22px 36px,#FACC15 36px 44px)',
    colours: ['#FACC15', '#F97316', '#22C55E', '#FDE68A'], particles: 'petals', emoji: '🌾', headline: ['Pongalo pongal!', 'Harvest the wins.'],
  },
  deepavali: {
    banner: 'from-[#3B0764] via-[#7E22CE] to-[#C2410C]', accent: 'text-amber-300', panel: 'from-obsidian via-obsidian to-[#2E0A45]', glow: 'bg-amber-500/40',
    ribbon: 'repeating-linear-gradient(90deg,#F59E0B 0 10px,#7E22CE 10px 20px,#E10613 20px 30px,#F59E0B 30px 40px)',
    colours: ['#F59E0B', '#FDE047', '#F97316', '#E879F9'], particles: 'sparks', emoji: '🪔', headline: ['Light up', 'the office.'],
  },
  pooja: {
    banner: 'from-[#9A3412] via-[#F97316] to-[#CA8A04]', accent: 'text-amber-200', panel: 'from-obsidian via-obsidian to-[#3A1A05]', glow: 'bg-amber-500/40',
    ribbon: 'repeating-linear-gradient(90deg,#F97316 0 12px,#FACC15 12px 24px,#16A34A 24px 30px)',
    colours: ['#F97316', '#FACC15', '#FB923C', '#16A34A'], particles: 'petals', emoji: '🌼', headline: ['Fresh start.', 'Blessed work.'],
  },
  eid: {
    banner: 'from-[#064E3B] via-[#047857] to-[#0F766E]', accent: 'text-amber-200', panel: 'from-obsidian via-obsidian to-[#042F24]', glow: 'bg-emerald-500/40',
    ribbon: 'repeating-linear-gradient(90deg,#047857 0 16px,#F5B700 16px 22px)',
    colours: ['#F5B700', '#FDE68A', '#34D399', '#FFFFFF'], particles: 'sparks', emoji: '🌙', headline: ['Eid Mubarak', 'from Prosmack.'],
  },
  national: {
    banner: 'from-[#EA580C] via-[#1E3A8A] to-[#15803D]', accent: 'text-orange-200', panel: 'from-obsidian via-obsidian to-[#0B2A1A]', glow: 'bg-orange-500/40',
    ribbon: 'linear-gradient(90deg,#FF9933 0 33.3%,#fff 33.3% 66.6%,#138808 66.6%)',
    colours: ['#FF9933', '#FFFFFF', '#138808', '#1E3A8A'], particles: 'confetti', emoji: '🇮🇳', headline: ['Proud team.', 'Proud nation.'],
  },
};

const FX_KEY = 'psk_fx';
const EVT = 'psk-fx';

/** Falling effects (snow, petals, confetti) on/off, remembered per device. */
export function useEffectsOn(): [boolean, (on: boolean) => void] {
  const read = () => { try { return localStorage.getItem(FX_KEY) !== '0'; } catch { return true; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    const h = () => setOn(read());
    window.addEventListener(EVT, h);
    return () => window.removeEventListener(EVT, h);
  }, []);
  const set = useCallback((v: boolean) => {
    try { localStorage.setItem(FX_KEY, v ? '1' : '0'); } catch { /* ignore */ }
    window.dispatchEvent(new Event(EVT));
  }, []);
  return [on, set];
}

/** Banner headline: a countdown before the day, a greeting on and after it. */
export function festiveMessage(f: FestivalWindow, d = new Date()): { title: string; sub: string } {
  const today = localYmd(d);
  const n = Math.round((Date.parse(f.day) - Date.parse(today)) / 86_400_000);
  const greet: Record<FestivalStyle, string> = {
    christmas: 'Wishing you and your family joy, peace and plenty of plum cake.',
    newyear: 'Thank you for a wonderful year. New projects, same awesome team!',
    pongal: 'May your home overflow with sweet pongal and your year with success.',
    deepavali: 'Wishing you a bright, safe and sweet Deepavali with your family.',
    pooja: 'Wishing you blessings, good health and a great year of work.',
    eid: 'Wishing you and your family peace, joy and togetherness.',
    national: 'Jai Hind! Proud to build the future together.',
  };
  if (f.style === 'christmas' && n === 1) return { title: 'It’s Christmas Eve!', sub: 'Santa is checking the task list twice. Make sure yours is on the “approved” side.' };
  if (n > 0) return { title: `${n} day${n === 1 ? '' : 's'} to ${f.name}`, sub: 'The office is all decorated. Finish strong and celebrate in style!' };
  if (n === 0) {
    return { title: `${festivalHello(f)}! ${LOOKS[f.style].emoji}`, sub: greet[f.style] };
  }
  return { title: `${f.name} greetings`, sub: greet[f.style] };
}

/** "Merry Christmas", "Ramzan Mubarak", "Happy Pongal"… */
export function festivalHello(f: FestivalWindow): string {
  if (f.style === 'christmas') return 'Merry Christmas';
  if (f.style === 'eid') return `${f.name} Mubarak`;
  return `Happy ${f.name}`;
}
