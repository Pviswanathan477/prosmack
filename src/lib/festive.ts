import { useCallback, useEffect, useState } from 'react';

/** Christmas season: 1 December to 6 January (local date). `?xmas=1` / `?xmas=0` forces it for previews. */
export function isChristmasSeason(d = new Date()): boolean {
  try {
    const f = new URLSearchParams(window.location.search).get('xmas');
    if (f === '1') return true;
    if (f === '0') return false;
  } catch { /* ignore */ }
  const m = d.getMonth();
  return m === 11 || (m === 0 && d.getDate() <= 6);
}

const SNOW_KEY = 'psk_snow';
const EVT = 'psk-snow';

/** Snowfall on/off, remembered per device and shared by every component that uses it. */
export function useSnow(): [boolean, (on: boolean) => void] {
  const read = () => { try { return localStorage.getItem(SNOW_KEY) !== '0'; } catch { return true; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    const h = () => setOn(read());
    window.addEventListener(EVT, h);
    return () => window.removeEventListener(EVT, h);
  }, []);
  const set = useCallback((v: boolean) => {
    try { localStorage.setItem(SNOW_KEY, v ? '1' : '0'); } catch { /* ignore */ }
    window.dispatchEvent(new Event(EVT));
  }, []);
  return [on, set];
}

/** Headline for the festive banner, depending on the date. */
export function festiveMessage(d = new Date()): { title: string; sub: string } {
  const m = d.getMonth(), day = d.getDate(), y = d.getFullYear();
  if (m === 11 && day < 24) {
    const xmas = new Date(y, 11, 25);
    const start = new Date(y, m, day);
    const n = Math.round((xmas.getTime() - start.getTime()) / 86_400_000);
    return { title: `${n} days to Christmas`, sub: 'The office is all lit up. Finish strong and let’s close the year in style!' };
  }
  if (m === 11 && day === 24) return { title: 'It’s Christmas Eve!', sub: 'Santa is checking the task list twice. Make sure yours is on the “approved” side.' };
  if (m === 11 && day === 25) return { title: 'Merry Christmas! 🎄', sub: 'Wishing you and your family joy, peace and plenty of plum cake.' };
  if (m === 11 && day < 31) return { title: 'Season’s greetings', sub: `A few days left in ${y}. Wrap up the year’s work and get ready for ${y + 1}.` };
  if (m === 11 && day === 31) return { title: `Goodbye ${y}, hello ${y + 1}!`, sub: 'Thank you for a wonderful year with Prosmack.' };
  return { title: `Happy New Year ${y}! 🎆`, sub: 'New year, new projects, same awesome team.' };
}
