import { createHash } from 'node:crypto';
import { db } from './db.js';
import { aiJson, aiProvider, aiText } from './ai.js';
import { addDays, dateIn, APP_TZ } from './time.js';
import { DESK_LABELS, NEWS_DESKS, type NewsDesk, type NewsLang } from '../../shared/types.js';

const DESK_QUERIES: Record<NewsDesk, { en: string; ta: string }> = {
  tn_politics: { en: '"Tamil Nadu" politics OR DMK OR AIADMK OR TVK', ta: 'தமிழ்நாடு அரசியல்' },
  india_politics: { en: 'India politics Parliament OR BJP OR Congress', ta: 'இந்திய அரசியல் நாடாளுமன்றம்' },
  geopolitics: { en: 'geopolitics OR diplomacy OR "foreign policy"', ta: 'உலக அரசியல் சர்வதேச' },
  business: { en: 'India business companies OR markets OR startups', ta: 'வணிகம் நிறுவனங்கள் பங்குச்சந்தை' },
  economy: { en: 'Indian economy GDP OR inflation OR RBI', ta: 'பொருளாதாரம் ரிசர்வ் வங்கி' },
  technology: { en: 'technology AI OR semiconductors OR startups India', ta: 'தொழில்நுட்பம் செயற்கை நுண்ணறிவு' },
};

const STALE_MS = 30 * 60 * 1000;
const BREAKING_RE = /\b(breaking|live|just in|urgent|alert|flash)\b|பிரேக்கிங்|அவசர|லைவ்/i;

export function feedUrl(desk: NewsDesk, lang: NewsLang): string {
  const q = encodeURIComponent(`${DESK_QUERIES[desk][lang]} when:2d`);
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

export function parseRss(xml: string): RawItem[] {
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
    if (!source) { const i = title.lastIndexOf(' - '); if (i > 0) source = title.slice(i + 3); }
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
    title.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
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
};

function articleId(lang: string, link: string, title: string) {
  return createHash('sha1').update(`${lang}|${title.toLowerCase()}|${link}`).digest('hex').slice(0, 24);
}

async function fetchDesk(desk: NewsDesk, lang: NewsLang): Promise<RawItem[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await fetch(feedUrl(desk, lang), { signal: ctrl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ProsmackNewsroom/1.0)' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return parseRss(await res.text());
  } finally { clearTimeout(timer); }
}

/** Refresh RSS for a language if stale; stores heuristic copy (AI enrichment is a separate, bounded call). */
export async function refreshNews(lang: NewsLang, force = false, maxAgeMs = STALE_MS): Promise<{ refreshed: boolean; errors: string[] }> {
  const sql = db();
  const key = `news:${lang}`;
  const [meta] = await sql`select fetched_at from news_meta where key = ${key}`;
  if (!force && meta && Date.now() - new Date(meta.fetchedAt).getTime() < maxAgeMs) return { refreshed: false, errors: [] };
  // Claim the refresh so concurrent instances don't stampede the feeds.
  await sql`insert into news_meta (key, fetched_at) values (${key}, now()) on conflict (key) do update set fetched_at = now()`;

  const errors: string[] = [];
  const results = await Promise.all(NEWS_DESKS.map(async (desk) => {
    try { return { desk, items: await fetchDesk(desk, lang) }; }
    catch (e) { errors.push(`${desk}: ${(e as Error).message}`); return { desk, items: [] as RawItem[] }; }
  }));

  // One multi-row insert for all desks (a round trip per story was very slow against a remote database).
  const rows: Record<string, unknown>[] = [];
  const ids = new Set<string>();
  for (const { desk, items } of results) {
    const fresh = dedupe(items.filter((i) => inWindow(i.publishedAt)).sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())).slice(0, 25);
    const copy = FALLBACK_COPY[desk];
    for (const it of fresh) {
      const id = articleId(lang, it.link, it.title);
      if (ids.has(id)) continue;
      ids.add(id);
      const breaking = Date.now() - it.publishedAt.getTime() < 3 * 3600_000 && BREAKING_RE.test(it.title);
      const summary = [it.title, it.description && it.description !== it.title ? it.description.slice(0, 220) : `Reported by ${it.source || 'news wire'}.`, `${DESK_LABELS[desk][lang]} · ${dateIn(APP_TZ, it.publishedAt)}`];
      rows.push({
        // snake_case keys: they are read by jsonb_to_recordset below, not by the client's camelCase transform.
        id, desk, lang, title: it.title.slice(0, 500), link: it.link, source: it.source.slice(0, 120), published_at: it.publishedAt.toISOString(),
        summary: JSON.stringify(summary), why_it_matters: copy.why, business_opportunity: copy.opp, implications: copy.impl, breaking,
      });
    }
  }
  if (rows.length) {
    await sql`insert into news_articles (id, desk, lang, title, link, source, published_at, summary, why_it_matters, business_opportunity, implications, breaking)
      select id, desk, lang, title, link, source, published_at, summary::jsonb, why_it_matters, business_opportunity, implications, breaking
      from jsonb_to_recordset(${sql.json(rows as any)}) as x(id text, desk text, lang text, title text, link text, source text,
        published_at timestamptz, summary text, why_it_matters text, business_opportunity text, implications text, breaking boolean)
      on conflict (id) do nothing`;
  }
  // Enforce the 2-day rolling window.
  const { yesterday } = newsWindow();
  await sql`delete from news_articles where (published_at at time zone ${APP_TZ})::date < ${yesterday}::date`;
  return { refreshed: true, errors };
}

export async function listNews(lang: NewsLang, desk?: NewsDesk) {
  const sql = db();
  const { yesterday } = newsWindow();
  const rows = await sql`select id, desk, lang, title, link, source, published_at, summary, why_it_matters, business_opportunity, implications, breaking, enriched
    from news_articles where lang = ${lang} and (published_at at time zone ${APP_TZ})::date >= ${yesterday}::date
    ${desk ? sql`and desk = ${desk}` : sql``} order by breaking desc, published_at desc limit 300`;
  // Cross-desk dedupe on read as well (the same story often appears in two desks).
  return dedupe(rows as any[]);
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
Structure: a 2-sentence overview, then a "##" section per desk (TN Politics, India Politics, Geopolitics, Business, Economy, Technology) with 2–4 bullets each, then "## What to watch" with 3 bullets and "## Opportunities" with 3 bullets. Only use the headlines provided.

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
