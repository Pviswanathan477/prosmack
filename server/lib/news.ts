import { createHash } from 'node:crypto';
import { db } from './db.js';
import { aiJson, aiProvider, aiText } from './ai.js';
import { addDays, dateIn, APP_TZ } from './time.js';
import { DESK_LABELS, NEWS_DESKS, type NewsDesk, type NewsLang } from '../../shared/types.js';
import { NEWS_SOURCES, classifyDesk, siteSearchUrl } from './newsSources.js';
import { cleanSummary, cleanTitle, isNotNews } from './newsClean.js';

const DESK_QUERIES: Record<NewsDesk, { en: string[]; ta: string[] }> = {
  tn_politics: { en: ['"Tamil Nadu" politics OR DMK OR AIADMK OR TVK'], ta: ['தமிழ்நாடு அரசியல்', 'திமுக OR அதிமுக OR தவெக'] },
  india_politics: { en: ['India politics Parliament OR BJP OR Congress'], ta: ['இந்திய அரசியல் நாடாளுமன்றம்'] },
  geopolitics: { en: ['geopolitics OR diplomacy OR "foreign policy"'], ta: ['உலக அரசியல் சர்வதேச'] },
  business: { en: ['India business companies OR markets OR startups'], ta: ['வணிகம் நிறுவனங்கள் பங்குச்சந்தை'] },
  economy: { en: ['Indian economy GDP OR inflation OR RBI'], ta: ['பொருளாதாரம் ரிசர்வ் வங்கி'] },
  technology: { en: ['technology AI OR semiconductors OR startups India'], ta: ['தொழில்நுட்பம் செயற்கை நுண்ணறிவு'] },
  // TNDIPR press releases, Government Orders and official announcements.
  tn_govt: {
    en: ['TNDIPR OR "Tamil Nadu government order" OR "G.O. issued" Tamil Nadu', '"Tamil Nadu government" announces OR launches OR scheme', '"Tamil Nadu" "press release" government OR minister', 'TNPSC OR "Tamil Nadu" recruitment notification'],
    ta: ['அரசாணை வெளியீடு', '"செய்தி வெளியீடு" தமிழ்நாடு அரசு', 'தமிழக அரசு அறிவிப்பு', 'முதல்வர் தொடங்கி வைத்தார் OR அடிக்கல் நாட்டினார்', 'டிஎன்பிஎஸ்சி அறிவிப்பு OR அரசுப் பணி'],
  },
};

const STALE_MS = 30 * 60 * 1000;
const BREAKING_RE = /\b(breaking|live|just in|urgent|alert|flash)\b|பிரேக்கிங்|அவசர|லைவ்/i;

export function feedUrls(desk: NewsDesk, lang: NewsLang): string[] {
  return DESK_QUERIES[desk][lang].map((q) => feedUrl(q, lang));
}

export function feedUrl(query: string, lang: NewsLang): string {
  const q = encodeURIComponent(`${query} when:2d`);
  return lang === 'ta'
    ? `https://news.google.com/rss/search?q=${q}&hl=ta&gl=IN&ceid=IN:ta`
    : `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`;
}

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
const stripTags = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export interface RawItem { title: string; link: string; source: string; publishedAt: Date; description: string; }

export function parseRss(xml: string, splitSourceFromTitle = true): RawItem[] {
  const out: RawItem[] = [];
  for (const m of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const block = m[1];
    const tag = (name: string) => {
      const t = block.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, 'i'));
      return t ? decodeEntities(t[1]).trim() : '';
    };
    let title = stripTags(tag('title'));
    const link = tag('link') || tag('guid');
    let source = stripTags(tag('source'));
    if (!source && splitSourceFromTitle) { const i = title.lastIndexOf(' - '); if (i > 0) source = title.slice(i + 3); }
    if (source && title.endsWith(' - ' + source)) title = title.slice(0, -(source.length + 3));
    const pub = new Date(tag('pubDate') || tag('dc:date') || Date.now());
    const description = stripTags(decodeEntities(tag('description')));
    if (!title || !/^https?:\/\//.test(link) || Number.isNaN(pub.getTime())) continue;
    out.push({ title, link, source, publishedAt: pub, description });
  }
  return out;
}

// ── near-duplicate headline removal ─────────────────────────
function tokens(title: string): Set<string> {
  return new Set(
    title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/)
      .filter((w) => w.length > 2 && !['the', 'and', 'for', 'with', 'from', 'that', 'this', 'after', 'over', 'says', 'said'].includes(w)),
  );
}
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}
export function dedupe<T extends { title: string }>(items: T[], threshold = 0.55): T[] {
  const kept: { item: T; tok: Set<string> }[] = [];
  for (const item of items) {
    const tok = tokens(item.title);
    if (kept.some((k) => jaccard(k.tok, tok) >= threshold)) continue;
    kept.push({ item, tok });
  }
  return kept.map((k) => k.item);
}

/** Today & yesterday in the org timezone. */
export function newsWindow(): { today: string; yesterday: string } {
  const today = dateIn(APP_TZ);
  return { today, yesterday: addDays(today, -1) };
}
export function inWindow(d: Date): boolean {
  const { today, yesterday } = newsWindow();
  const day = dateIn(APP_TZ, d);
  return day === today || day === yesterday;
}

const FALLBACK_COPY: Record<NewsDesk, { why: string; opp: string; impl: string }> = {
  tn_politics: { why: 'Shapes state policy priorities, welfare schemes and the political climate in Tamil Nadu.', opp: 'Track tenders, district-level programmes and stakeholder outreach windows.', impl: 'Watch for alliance shifts and their effect on upcoming state decisions.' },
  india_politics: { why: 'National political moves influence legislation, budgets and regulatory direction.', opp: 'Anticipate policy-driven demand and compliance-advisory needs.', impl: 'Could change the legislative agenda and centre–state dynamics.' },
  geopolitics: { why: 'Global events shift trade routes, supply chains, energy prices and currency markets.', opp: 'Diversify suppliers and explore markets opened by realignments.', impl: 'Expect knock-on effects on India’s diplomatic and trade posture.' },
  business: { why: 'Corporate moves signal sector momentum and competitive pressure.', opp: 'Identify partnership, vendor or client prospects among the companies named.', impl: 'May reshape market share and pricing in the sector.' },
  economy: { why: 'Macro indicators drive interest rates, consumer demand and investment.', opp: 'Time pricing, hiring and capital decisions against the trend.', impl: 'Policy responses from RBI/Government may follow.' },
  technology: { why: 'Technology shifts change how products are built, sold and regulated.', opp: 'Evaluate tools and services you can adopt or resell early.', impl: 'Regulators and incumbents may respond; watch standards and policy.' },
  tn_govt: { why: 'Official orders and announcements set what departments will fund, enforce and implement next.', opp: 'Track schemes, tenders and outreach campaigns that need agencies, vendors or communication support.', impl: 'Departments and districts will act on this; expect follow-up notifications and deadlines.' },
};

function articleId(lang: string, link: string, title: string) {
  return createHash('sha1').update(`${lang}|${title.toLowerCase()}|${link}`).digest('hex').slice(0, 24);
}

async function fetchFeed(url: string, timeoutMs = 9_000): Promise<RawItem[]> {
  const google = url.startsWith('https://news.google.com/');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ProsmackNewsroom/1.0)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseRss(await res.text(), google);
  } finally { clearTimeout(timer); }
}

const MAX_PER_DESK = 150;

/** Refresh RSS for a language if stale; stores heuristic copy (AI enrichment is a separate, bounded call). */
export async function refreshNews(lang: NewsLang, force = false, maxAgeMs = STALE_MS): Promise<{ refreshed: boolean; errors: string[]; allFailed?: boolean }> {
  const sql = db();
  const key = `news:${lang}`;
  const [meta] = await sql`select fetched_at from news_meta where key = ${key}`;
  if (!force && meta && Date.now() - new Date(meta.fetchedAt).getTime() < maxAgeMs) return { refreshed: false, errors: [] };
  // Claim the refresh so concurrent instances don't stampede the feeds.
  await sql`insert into news_meta (key, fetched_at) values (${key}, now()) on conflict (key) do update set fetched_at = now()`;

  // 1) Per-desk topic searches (already labelled with their desk). 2) Every outlet, via a Google News
  //    site: search and its own RSS, sorted into desks by keyword rules. All fetched in parallel.
  type Job = { label: string; url: string; desk?: NewsDesk; source?: string; optional?: boolean };
  const jobs: Job[] = NEWS_DESKS.flatMap((desk) => feedUrls(desk, lang).map((url) => ({ label: desk, url, desk })));
  for (const src of NEWS_SOURCES.filter((x) => x.lang === lang)) {
    if (src.site) jobs.push({ label: src.name, url: siteSearchUrl(src.site, lang), source: src.name, desk: src.desk, optional: src.optional });
    for (const url of src.rss ?? []) jobs.push({ label: `${src.name} RSS`, url, source: src.name, desk: src.desk, optional: true });
  }
  const errors: string[] = [];
  const results = await Promise.all(jobs.map(async (job) => {
    try { return { job, items: await fetchFeed(job.url) }; }
    catch (e) { if (!job.optional) errors.push(`${job.label}: ${(e as Error).message}`); return { job, items: [] as RawItem[] }; }
  }));

  const byDesk = new Map<NewsDesk, RawItem[]>(NEWS_DESKS.map((d) => [d, []]));
  for (const { job, items } of results) {
    for (const it of items) {
      if (!inWindow(it.publishedAt) || isNotNews(it.title)) continue;
      if (job.source) it.source = job.source; // outlet feeds: one consistent outlet name
      // Breaking is judged on the raw headline (cleaning removes the "BREAKING" tag itself).
      (it as RawItem & { rawTitle?: string }).rawTitle = it.title;
      it.title = cleanTitle(it.title, lang, it.source);
      const desk = job.desk ?? classifyDesk(it.title, it.description);
      if (desk) byDesk.get(desk)!.push(it);
    }
  }

  const rows: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const desk of NEWS_DESKS) {
    const fresh = dedupe(byDesk.get(desk)!.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())).slice(0, MAX_PER_DESK);
    const copy = FALLBACK_COPY[desk];
    for (const it of fresh) {
      const id = articleId(lang, it.link, it.title);
      if (seen.has(id)) continue;
      seen.add(id);
      const raw = (it as RawItem & { rawTitle?: string }).rawTitle ?? it.title;
      const breaking = Date.now() - it.publishedAt.getTime() < 3 * 3600_000 && BREAKING_RE.test(raw);
      const summary = cleanSummary([it.description?.slice(0, 260) ?? ''], it.title, raw);
      rows.push({ id, desk, lang, title: it.title.slice(0, 500), link: it.link, source: (it.source || '').slice(0, 120), published_at: it.publishedAt.toISOString(),
        summary, why_it_matters: copy.why, business_opportunity: copy.opp, implications: copy.impl, breaking });
    }
  }
  // One round-trip for the whole batch.
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    await sql`insert into news_articles (id, desk, lang, title, link, source, published_at, summary, why_it_matters, business_opportunity, implications, breaking)
      select id, desk, lang, title, link, source, published_at, summary, why_it_matters, business_opportunity, implications, breaking
      from jsonb_to_recordset(${sql.json(chunk as any)}) as x(id text, desk text, lang text, title text, link text, source text, published_at timestamptz,
        summary jsonb, why_it_matters text, business_opportunity text, implications text, breaking boolean)
      on conflict (id) do nothing`;
  }
  // Enforce the 2-day rolling window.
  const { yesterday } = newsWindow();
  await sql`delete from news_articles where (published_at at time zone ${APP_TZ})::date < ${yesterday}::date`;
  const required = jobs.filter((j) => !j.optional).length;
  return { refreshed: true, errors, allFailed: errors.length >= required };
}

export async function listNews(lang: NewsLang, desk?: NewsDesk) {
  const sql = db();
  const { yesterday } = newsWindow();
  const { today } = newsWindow();
  // "Breaking" only counts on the day it was published, so yesterday's breaking stories drop out of the top.
  const rows = await sql`select id, desk, lang, title, link, source, published_at, summary, why_it_matters, business_opportunity, implications,
      (breaking and (published_at at time zone ${APP_TZ})::date = ${today}::date) as breaking, enriched
    from news_articles where lang = ${lang} and (published_at at time zone ${APP_TZ})::date >= ${yesterday}::date
    ${desk ? sql`and desk = ${desk}` : sql``}
    order by (breaking and (published_at at time zone ${APP_TZ})::date = ${today}::date) desc, published_at desc limit 1200`;
  // Clean on read too, so stories stored before the cleaner existed are tidied without a re-fetch.
  const cleaned = (rows as any[]).filter((r) => !isNotNews(r.title)).map((r) => {
    const title = cleanTitle(r.title, lang, r.source);
    return { ...r, title, summary: cleanSummary(r.summary, title, r.title) };
  });
  // Cross-desk dedupe on read as well (the same story often appears in two desks).
  return dedupe(cleaned);
}

interface Enrichment { i: number; summary: string[]; whyItMatters: string; businessOpportunity: string; implications: string; breaking: boolean; }

/** AI-enrich up to `limit` un-enriched articles of a desk. Bounded so it fits in one serverless call. */
export async function enrichDesk(lang: NewsLang, desk: NewsDesk, limit = 8): Promise<number> {
  if (!aiProvider()) return 0;
  const sql = db();
  const rows = await sql`select id, title, source, published_at from news_articles where lang = ${lang} and desk = ${desk} and not enriched
    order by published_at desc limit ${limit}`;
  if (!rows.length) return 0;
  const language = lang === 'ta' ? 'Tamil (தமிழ்)' : 'English';
  const list = rows.map((r: any, i: number) => `${i}. [${r.source}] ${r.title} (${new Date(r.publishedAt).toISOString()})`).join('\n');
  const out = await aiJson<{ items: Enrichment[] }>(
    `You are the editor of the Prosmack Intelligence Newsroom (${DESK_LABELS[desk].en} desk), writing for business and political strategists in Tamil Nadu, India. Be factual; only use what the headline supports and avoid speculation presented as fact.`,
    `For each headline below write, in ${language}:
- summary: exactly 3 short lines (each ≤ 25 words)
- whyItMatters: 1–2 sentences
- businessOpportunity: 1–2 sentences, concrete
- implications: 1–2 sentences on political/industry implications
- breaking: true only if this is clearly a fast-developing breaking story
Return {"items":[{"i":0,"summary":["","",""],"whyItMatters":"","businessOpportunity":"","implications":"","breaking":false}, ...]}

Headlines:
${list}`,
    { maxTokens: 6000, effort: 'low' },
  );
  if (!out?.items?.length) return 0;
  let n = 0;
  for (const e of out.items) {
    const row: any = rows[e.i];
    if (!row || !Array.isArray(e.summary)) continue;
    await sql`update news_articles set summary = ${sql.json(e.summary.slice(0, 3).map(String))}, why_it_matters = ${String(e.whyItMatters || '').slice(0, 1000)},
      business_opportunity = ${String(e.businessOpportunity || '').slice(0, 1000)}, implications = ${String(e.implications || '').slice(0, 1000)},
      breaking = breaking or ${!!e.breaking}, enriched = true where id = ${row.id}`;
    n++;
  }
  return n;
}

/** Morning (7 AM) / Evening (7 PM) briefing, generated once per slot/day/lang and cached. */
export async function getBriefing(slot: 'morning' | 'evening', lang: NewsLang, opts: { generate?: boolean; date?: string } = {}) {
  const sql = db();
  const date = opts.date ?? dateIn(APP_TZ);
  const id = `${date}:${slot}:${lang}`;
  const [existing] = await sql`select id, slot, lang, brief_date, content, created_at from briefings where id = ${id}`;
  if (existing || !opts.generate) return existing ?? null;

  await refreshNews(lang).catch(() => {});
  const articles = await listNews(lang);
  if (!articles.length) return null;
  const top = articles.slice(0, 36);
  let content: string;
  const label = slot === 'morning' ? (lang === 'ta' ? 'காலை விளக்கம்' : 'Morning Briefing') : (lang === 'ta' ? 'மாலை விளக்கம்' : 'Evening Briefing');
  if (aiProvider()) {
    const list = top.map((a: any) => `- [${DESK_LABELS[a.desk as NewsDesk].en}] ${a.title} (${a.source})`).join('\n');
    content = await aiText(
      'You are the chief editor of the Prosmack Intelligence Newsroom. Write crisp, factual executive briefings in Markdown.',
      `Write the ${label} for ${date} in ${lang === 'ta' ? 'Tamil' : 'English'}.
Structure: a 2-sentence overview, then a "##" section per desk (TN Politics, India Politics, Geopolitics, Business, Economy, Technology, TN Govt announcements & GOs) with 2–4 bullets each, then "## What to watch" with 3 bullets and "## Opportunities" with 3 bullets. Only use the headlines provided.

Headlines:
${list}`,
      { maxTokens: 4000, effort: 'low' },
    ).catch(() => '');
  } else content = '';
  if (!content) {
    const byDesk = NEWS_DESKS.map((d) => {
      const items = top.filter((a: any) => a.desk === d).slice(0, 4);
      return items.length ? `## ${DESK_LABELS[d][lang]}\n${items.map((a: any) => `- ${a.title} — _${a.source}_`).join('\n')}` : '';
    }).filter(Boolean);
    content = `# ${label} · ${date}\n\n${byDesk.join('\n\n')}`;
  }
  const [row] = await sql`insert into briefings (id, slot, lang, brief_date, content) values (${id}, ${slot}, ${lang}, ${date}, ${content})
    on conflict (id) do update set content = excluded.content returning id, slot, lang, brief_date, content, created_at`;
  return row;
}
