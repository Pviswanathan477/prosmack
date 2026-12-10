import { createHash } from 'node:crypto';
import { db } from './db.js';
import { getFeatures } from './auth.js';
import { notify } from './notify.js';
import { parseRss, refreshNews, type RawItem } from './news.js';
import { cleanTitle, isNotNews } from './newsClean.js';

/**
 * Keyword alerts: for every keyword users follow (e.g. "CM", "TVK", "DMK"), search Google News
 * (English + Tamil) for the last day and notify — bell + device push — on each new matching headline.
 * Runs from /api/cron/news-alerts (every 15 min via GitHub Actions) and opportunistically while
 * anyone has the app open (throttled to once per 10 minutes across all instances).
 */
const MAX_KEYWORDS_PER_RUN = 30;
const MAX_PUSHES_PER_USER_PER_RUN = 5;
const FRESH_MS = 24 * 60 * 60 * 1000;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Common Tamil Nadu keywords ↔ their Tamil / spelled-out forms, so an alert for "CM" also fires on
 * "முதல்வர்" and "Chief Minister", and "DMK" on "திமுக" (but not "அதிமுக").
 */
const ALIASES: Record<string, string[]> = {
  cm: ['chief minister', 'முதல்வர்', 'முதலமைச்சர்', 'stalin', 'ஸ்டாலின்'],
  'chief minister': ['cm', 'முதல்வர்', 'முதலமைச்சர்'],
  dmk: ['!திமுக', 'dravida munnetra kazhagam'],
  aiadmk: ['அதிமுக', 'admk'],
  admk: ['அதிமுக', 'aiadmk'],
  tvk: ['தவெக', 'tamilaga vettri kazhagam', 'தமிழக வெற்றிக் கழக'],
  vijay: ['விஜய்'],
  stalin: ['ஸ்டாலின்'],
  udhayanidhi: ['உதயநிதி'],
  eps: ['எடப்பாடி', 'பழனிசாமி', 'palaniswami', 'edappadi'],
  edappadi: ['எடப்பாடி', 'eps'],
  bjp: ['பாஜக', 'பா.ஜ.க'],
  congress: ['காங்கிரஸ்'],
  annamalai: ['அண்ணாமலை'],
  seeman: ['சீமான்'],
  ntk: ['நாம் தமிழர்', 'seeman', 'சீமான்'],
  pmk: ['பாமக'],
  vck: ['விசிக', 'திருமாவளவன்', 'thirumavalavan'],
  modi: ['மோடி'],
  'prime minister': ['பிரதமர்', 'pm modi'],
  rbi: ['ரிசர்வ் வங்கி'],
  isro: ['இஸ்ரோ'],
  governor: ['ஆளுநர்'],
  tndipr: ['செய்தி வெளியீடு'],
  'g.o.': ['அரசாணை', 'government order'],
  go: ['அரசாணை', 'government order', 'g.o.'],
};
const TAMIL = /[\u0B80-\u0BFF]/;

/** All terms an alert keyword should match (itself + known aliases). */
export function alertTerms(keyword: string): string[] {
  const k = keyword.trim().toLowerCase();
  return [k, ...(ALIASES[k] ?? [])];
}

function termMatcher(term: string): (text: string) => boolean {
  // "!x" = Tamil term that must not be preceded by அ (திமுக vs அதிமுக).
  if (term.startsWith('!')) { const re = new RegExp(`(?<!அ)${escapeRe(term.slice(1))}`, 'u'); return (t) => re.test(t); }
  if (/^[\x20-\x7e]+$/.test(term)) {
    const re = new RegExp(`(^|[^a-z0-9])${escapeRe(term)}(?=$|[^a-z0-9])`, 'i');
    return (t) => re.test(t);
  }
  return (t) => t.toLowerCase().includes(term);
}

/** Whole-word match for Latin keywords ("CM" ≠ "CMS"); substring match for Tamil; plus known aliases. */
export function keywordMatcher(keyword: string): (text: string) => boolean {
  if (!keyword.trim()) return () => false;
  const ms = alertTerms(keyword).map(termMatcher);
  return (t) => ms.some((m) => m(t));
}

/** Google News search for a keyword; the Tamil feed searches the keyword's Tamil form when there is one. */
export function keywordFeedUrl(keyword: string, lang: 'en' | 'ta'): string {
  const terms = alertTerms(keyword).map((t) => t.replace(/^!/, ''));
  const pick = lang === 'ta' ? (terms.find((t) => TAMIL.test(t)) ?? keyword) : keyword;
  const q = encodeURIComponent(`"${pick}" when:1d`);
  return lang === 'ta'
    ? `https://news.google.com/rss/search?q=${q}&hl=ta&gl=IN&ceid=IN:ta`
    : `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`;
}

/** Same story in two feeds → same id, so a headline is only ever alerted once per user. */
export function headlineId(title: string): string {
  const norm = title.replace(/\s+-\s+[^-]+$/, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return createHash('sha1').update(norm).digest('hex').slice(0, 20);
}

async function fetchFeed(url: string): Promise<RawItem[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ProsmackNewsroom/1.0)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseRss(await res.text());
  } finally { clearTimeout(timer); }
}

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

export interface AlertRunResult { keywords: number; headlines: number; notified: number; errors: number; skipped?: string }

export async function runKeywordAlerts(opts: { fetcher?: (url: string) => Promise<RawItem[]> } = {}): Promise<AlertRunResult> {
  const sql = db();
  const features = await getFeatures(true);
  const rows = await sql`
    select ka.user_id, ka.keyword, u.role
    from keyword_alerts ka join users u on u.id = ka.user_id and u.status = 'active'
    order by ka.created_at`;
  const allowed = rows.filter((r: any) =>
    r.role === 'developer' || (r.role === 'admin' ? features.admin.newsroom : features.employee.newsroom));
  if (!allowed.length) return { keywords: 0, headlines: 0, notified: 0, errors: 0 };

  const unique = [...new Map(allowed.map((r: any) => [String(r.keyword).trim().toLowerCase(), String(r.keyword).trim()])).values()]
    .slice(0, MAX_KEYWORDS_PER_RUN);
  const fetcher = opts.fetcher ?? fetchFeed;
  let errors = 0;
  const jobs = unique.flatMap((kw) => (['en', 'ta'] as const).map((lang) => ({ kw, lang })));
  const results = await pool(jobs, 8, async ({ kw, lang }) => {
    try { return { kw, items: await fetcher(keywordFeedUrl(kw, lang)) }; }
    catch { errors++; return { kw, items: [] as RawItem[] }; }
  });

  // Also scan everything already in the newsroom (all outlets, both languages) from the last day.
  const stored = await sql`select title, link, source, published_at from news_articles where published_at > now() - interval '1 day'`;
  const storedItems: RawItem[] = (stored as any[]).filter((a) => !isNotNews(a.title)).map((a) => ({ title: a.title, link: a.link, source: a.source, publishedAt: new Date(a.publishedAt), description: '' }));
  for (const kw of unique) results.push({ kw, items: storedItems });

  // Fresh, de-duplicated headlines per keyword (newest first).
  const now = Date.now();
  const byKeyword = new Map<string, RawItem[]>();
  for (const { kw, items } of results) {
    const match = keywordMatcher(kw);
    const list = byKeyword.get(kw.toLowerCase()) ?? [];
    for (const it of items) {
      if (now - it.publishedAt.getTime() > FRESH_MS) continue;
      if (!match(`${it.title} ${it.description ?? ''}`)) continue;
      list.push(it);
    }
    byKeyword.set(kw.toLowerCase(), list);
  }
  let headlines = 0;
  for (const [k, list] of byKeyword) {
    const seen = new Set<string>();
    const uniq = list.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime()).filter((it) => {
      const id = headlineId(it.title);
      if (seen.has(id)) return false;
      seen.add(id); return true;
    });
    byKeyword.set(k, uniq);
    headlines += uniq.length;
  }

  // Notify each user about their keywords (bell + push), capped per run so nobody gets flooded.
  let notified = 0;
  const perUser = new Map<string, number>();
  for (const r of allowed as any[]) {
    const list = byKeyword.get(String(r.keyword).trim().toLowerCase()) ?? [];
    for (const it of list) {
      const used = perUser.get(r.userId) ?? 0;
      if (used >= MAX_PUSHES_PER_USER_PER_RUN) break;
      const title = cleanTitle(it.title, TAMIL.test(it.title) ? 'ta' : 'en', it.source);
      const n = await notify([r.userId], {
        title: `🔔 ${String(r.keyword).toUpperCase()} · News alert`,
        body: `${title}${it.source ? ` — ${it.source}` : ''}`,
        kind: 'news',
        link: '/newsroom',
        pushUrl: it.link,
        dedupeKey: `kw:${headlineId(it.title)}`,
      });
      if (n) { notified++; perUser.set(r.userId, used + 1); }
    }
  }
  return { keywords: unique.length, headlines, notified, errors };
}

/** Run at most once per `minutes` across all serverless instances. */
export async function maybeRunKeywordAlerts(minutes = 10): Promise<AlertRunResult | null> {
  const sql = db();
  const claimed = await sql`
    insert into news_meta (key, fetched_at) values ('alerts:last_run', now())
    on conflict (key) do update set fetched_at = now()
    where news_meta.fetched_at < now() - make_interval(mins => ${minutes})
    returning key`;
  if (!claimed.length) return null;
  // Keep both newsroom languages fresh so readers never wait on the feeds.
  await Promise.all((['en', 'ta'] as const).map((l) => refreshNews(l).catch(() => null)));
  return runKeywordAlerts();
}
