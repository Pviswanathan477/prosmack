import { db } from './db.js';

export interface Holiday { date: string; name: string; kind: 'weekend' | 'govt' | 'festival' | 'company'; source: string }

/**
 * Gazetted holidays for Central Government offices (DoPT list). These are office holidays.
 * 2027: DoPT order of July 2026. Add next year's list here when DoPT publishes it.
 */
const GAZETTED: Record<string, [string, string][]> = {
  '2026': [
    ['2026-01-26', 'Republic Day'], ['2026-08-15', 'Independence Day'], ['2026-10-02', "Mahatma Gandhi's Birthday"],
    ['2026-12-25', 'Christmas Day'],
  ],
  '2027': [
    ['2027-01-26', 'Republic Day'], ['2027-03-10', 'Id-ul-Fitr'], ['2027-03-23', 'Holi'], ['2027-03-26', 'Good Friday'],
    ['2027-04-15', 'Ram Navami'], ['2027-04-19', 'Mahavir Jayanti'], ['2027-05-17', 'Id-ul-Zuha (Bakrid)'],
    ['2027-05-20', 'Buddha Purnima'], ['2027-06-16', 'Muharram'], ['2027-08-15', 'Independence Day'],
    ['2027-08-15', 'Milad-un-Nabi (Id-e-Milad)'], ['2027-08-25', 'Janmashtami'], ['2027-10-02', "Mahatma Gandhi's Birthday"],
    ['2027-10-09', 'Dussehra (Vijaya Dashami)'], ['2027-10-29', 'Diwali (Deepavali)'], ['2027-11-14', "Guru Nanak's Birthday"],
    ['2027-12-25', 'Christmas Day'],
  ],
};

/** Google's public "Holidays in India" calendar (no API key needed). Override with HOLIDAY_ICS_URL. */
const ICS_URL = process.env.HOLIDAY_ICS_URL
  || 'https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics';
const FEED_KEY = 'holiday_feed';
const FEED_TTL_MS = 24 * 3600_000;
const RETRY_MS = 3600_000;

export interface FeedItem { date: string; name: string; public: boolean }
interface FeedCache { fetchedAt: string | null; triedAt: string; ok: boolean; items: FeedItem[] }

/** Parse VEVENTs out of an iCalendar file: all-day DTSTART, SUMMARY and whether DESCRIPTION says "Public holiday". */
export function parseIcs(text: string): FeedItem[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const out: FeedItem[] = [];
  for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const body = block.split('END:VEVENT')[0];
    const field = (k: string) => body.match(new RegExp(`^${k}(?:;[^:\\r\\n]*)?:(.*)$`, 'm'))?.[1]?.trim() ?? '';
    const d = field('DTSTART').match(/^(\d{4})(\d{2})(\d{2})/);
    const name = field('SUMMARY').replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').trim();
    if (!d || !name) continue;
    const desc = field('DESCRIPTION').toLowerCase();
    out.push({ date: `${d[1]}-${d[2]}-${d[3]}`, name: name.slice(0, 120), public: desc.startsWith('public holiday') });
  }
  return out;
}

async function readCache(): Promise<FeedCache | null> {
  const [row] = await db()`select value from settings where key = ${FEED_KEY}`;
  return (row?.value as FeedCache) ?? null;
}

/** Holidays from the online calendar, cached in settings for a day. Never throws. */
export async function onlineHolidays(): Promise<{ items: FeedItem[]; ok: boolean; fetchedAt: string | null }> {
  let cache: FeedCache | null = null;
  try { cache = await readCache(); } catch { /* ignore */ }
  const fresh = cache?.ok && cache.fetchedAt && Date.now() - Date.parse(cache.fetchedAt) < FEED_TTL_MS;
  const recentlyTried = cache && Date.now() - Date.parse(cache.triedAt) < RETRY_MS;
  if (cache && (fresh || recentlyTried)) return { items: cache.items, ok: cache.ok, fetchedAt: cache.fetchedAt };
  const now = new Date().toISOString();
  let next: FeedCache;
  try {
    const res = await fetch(ICS_URL, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const items = parseIcs(await res.text());
    if (!items.length) throw new Error('empty calendar');
    next = { fetchedAt: now, triedAt: now, ok: true, items };
  } catch (e) {
    console.warn('[holidays] online calendar unavailable:', (e as Error).message);
    next = { fetchedAt: cache?.fetchedAt ?? null, triedAt: now, ok: false, items: cache?.items ?? [] };
  }
  try {
    await db()`insert into settings (key, value) values (${FEED_KEY}, ${db().json(next as any)})
      on conflict (key) do update set value = excluded.value, updated_at = now()`;
  } catch { /* ignore */ }
  return { items: next.items, ok: next.ok, fetchedAt: next.fetchedAt };
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

/**
 * Holidays between start and end (inclusive): every Sunday, the DoPT gazetted list, and
 * festivals/observances from the online calendar. Years with no DoPT list use the online
 * calendar's "Public holiday" entries as government holidays.
 */
export async function holidaysBetween(start: string, end: string): Promise<{ holidays: Holiday[]; feed: { ok: boolean; fetchedAt: string | null } }> {
  const out: Holiday[] = [];
  const d = new Date(start + 'T12:00:00Z');
  for (; d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0) out.push({ date: d.toISOString().slice(0, 10), name: 'Sunday – weekend holiday', kind: 'weekend', source: 'weekly' });
  }
  const years = new Set([start.slice(0, 4), end.slice(0, 4)]);
  for (const y of years) {
    for (const [date, name] of GAZETTED[y] ?? []) if (date >= start && date <= end) out.push({ date, name, kind: 'govt', source: 'DoPT gazetted list' });
  }
  const feed = await onlineHolidays();
  for (const f of feed.items) {
    if (f.date < start || f.date > end) continue;
    const hasList = !!GAZETTED[f.date.slice(0, 4)];
    const dup = out.some((h) => h.date === f.date && h.kind === 'govt' && (norm(h.name).includes(norm(f.name).slice(0, 6)) || norm(f.name).includes(norm(h.name).slice(0, 6))));
    if (dup) continue;
    out.push({ date: f.date, name: f.name, kind: !hasList && f.public ? 'govt' : 'festival', source: 'Google Holidays in India' });
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return { holidays: out, feed: { ok: feed.ok, fetchedAt: feed.fetchedAt } };
}
