import { db } from '../lib/db.js';
import { HttpError, oneOf, str, uuid, type Router } from '../lib/http.js';
import { requireFeature, requireRole } from '../lib/auth.js';
import { enrichDesk, getBriefing, listNews, refreshNews } from '../lib/news.js';
import { notify } from '../lib/notify.js';
import { alertTerms, headlineId, keywordMatcher } from '../lib/alerts.js';
import { cleanTitle, isNotNews } from '../lib/newsClean.js';
import { hourIn, dateIn, addDays, APP_TZ } from '../lib/time.js';
import { audit } from '../lib/audit.js';
import { NEWS_DESKS } from '../../shared/types.js';
import { NEWS_SOURCES } from '../lib/newsSources.js';

const LANGS = ['en', 'ta'] as const;
const gate = { admin: 'newsroom', employee: 'newsroom' } as const;

export function newsRoutes(r: Router) {
  r.get('/news', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const lang = oneOf(ctx.query.get('lang'), 'lang', LANGS, 'en');
    const desk = ctx.query.get('desk') ? oneOf(ctx.query.get('desk'), 'desk', NEWS_DESKS) : undefined;
    let errors: string[] = [];
    let allFailed = false;
    let articles = await listNews(lang, desk);
    // Only make the reader wait for the feeds when there is nothing to show (or it's very old).
    // Otherwise the background poll and the 15-min cron keep it fresh.
    const maxAge = articles.length ? 3 * 60 * 60 * 1000 : 0;
    try {
      const r = await refreshNews(lang, false, maxAge || undefined);
      errors = r.errors; allFailed = !!r.allFailed;
      if (r.refreshed) articles = await listNews(lang, desk);
    } catch (e) { errors = [(e as Error).message]; allFailed = true; }
    const sql = db();
    const alerts = await sql`select id, keyword from keyword_alerts where user_id = ${u.id} order by created_at`;
    // Keyword alerts → notifications (deduped per article).
    let sent = 0;
    const matchers = alerts.map((k: any) => ({ keyword: String(k.keyword), match: keywordMatcher(String(k.keyword)) }));
    for (const a of articles as any[]) {
      if (sent >= 5) break;
      const hit = matchers.find((m) => m.match(a.title));
      if (!hit) continue;
      sent += await notify([u.id], {
        title: `🔔 ${hit.keyword.toUpperCase()} · News alert`, body: `${a.title}${a.source ? ` — ${a.source}` : ''}`,
        kind: 'news', link: '/newsroom', pushUrl: a.link, dedupeKey: `kw:${headlineId(a.title)}`,
      });
    }
    const { today } = { today: dateIn(APP_TZ) };
    return { lang, window: { from: addDays(today, -1), to: today }, articles, alerts, feedErrors: allFailed ? errors.slice(0, 10) : [] };
  });

  r.post('/news/enrich', async (ctx) => {
    await requireFeature(ctx, gate);
    const lang = oneOf(ctx.body.lang, 'lang', LANGS, 'en');
    const desk = oneOf(ctx.body.desk, 'desk', NEWS_DESKS);
    return { enriched: await enrichDesk(lang, desk) };
  });

  r.post('/news/refresh', async (ctx) => {
    requireRole(ctx, 'developer', 'admin');
    await requireFeature(ctx, gate);
    const lang = oneOf(ctx.body.lang, 'lang', LANGS, 'en');
    const res = await refreshNews(lang, true);
    await audit(ctx, 'news.refresh', lang, { errors: res.errors.length });
    return res;
  });

  /** Stories per outlet in the current 2-day window, so admins can see which sources are coming through. */
  r.get('/news/sources', async (ctx) => {
    requireRole(ctx, 'developer', 'admin');
    await requireFeature(ctx, gate);
    const lang = oneOf(ctx.query.get('lang'), 'lang', LANGS, 'en');
    const { yesterday } = { yesterday: addDays(dateIn(APP_TZ), -1) };
    const rows = await db()`select source, count(*)::int as count, max(published_at) as latest from news_articles
      where lang = ${lang} and (published_at at time zone ${APP_TZ})::date >= ${yesterday}::date group by source order by count(*) desc`;
    const byName = new Map(rows.map((r: any) => [r.source, r]));
    const outlets = NEWS_SOURCES.filter((s) => s.lang === lang).map((s) => ({ name: s.name, count: (byName.get(s.name) as any)?.count ?? 0, latest: (byName.get(s.name) as any)?.latest ?? null }));
    const others = rows.filter((r: any) => !NEWS_SOURCES.some((s) => s.name === r.source)).map((r: any) => ({ name: r.source || 'Unknown', count: r.count, latest: r.latest }));
    return { lang, outlets, others };
  });

  r.get('/news/briefing', async (ctx) => {
    await requireFeature(ctx, gate);
    const lang = oneOf(ctx.query.get('lang'), 'lang', LANGS, 'en');
    const slot = oneOf(ctx.query.get('slot'), 'slot', ['morning', 'evening'] as const, hourIn(APP_TZ) >= 19 ? 'evening' : 'morning');
    const hour = hourIn(APP_TZ);
    const today = dateIn(APP_TZ);
    const due = slot === 'morning' ? hour >= 7 : hour >= 19;
    let briefing = await getBriefing(slot, lang, { generate: due, date: today });
    let note = '';
    if (!briefing && !due) {
      // Before the slot time: show the most recent one available.
      const prev = slot === 'morning' ? { s: 'evening' as const, d: addDays(today, -1) } : { s: 'morning' as const, d: today };
      briefing = await getBriefing(prev.s, lang, { generate: false, date: prev.d });
      note = `Today's ${slot} briefing publishes at ${slot === 'morning' ? '7:00 AM' : '7:00 PM'} (${APP_TZ}).`;
    }
    return { briefing, note };
  });

  // Keyword alerts
  r.post('/news/alerts', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const keyword = str(ctx.body.keyword, 'Keyword', { min: 2, max: 60 });
    const sql = db();
    const [{ n }] = await sql`select count(*)::int as n from keyword_alerts where user_id = ${u.id}`;
    if (n >= 25) throw new HttpError(400, 'Maximum 25 keyword alerts');
    const [row] = await sql`insert into keyword_alerts (user_id, keyword) values (${u.id}, ${keyword}) on conflict do nothing returning id, keyword`;
    if (!row) throw new HttpError(409, 'Alert already exists');
    return { alert: row };
  });
  /** Stories from the last two days (both languages) that match each of my alert keywords. */
  r.get('/news/alerts/matches', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const sql = db();
    const alerts = await sql`select id, keyword from keyword_alerts where user_id = ${u.id} order by created_at`;
    if (!alerts.length) return { matches: [] };
    const { yesterday } = { yesterday: addDays(dateIn(APP_TZ), -1) };
    const rows = await sql`select id, desk, lang, title, link, source, published_at from news_articles
      where (published_at at time zone ${APP_TZ})::date >= ${yesterday}::date order by published_at desc limit 3000`;
    const items = (rows as any[]).filter((r) => !isNotNews(r.title)).map((r) => ({ ...r, title: cleanTitle(r.title, r.lang, r.source) }));
    const matches = alerts.map((a: any) => {
      const m = keywordMatcher(String(a.keyword));
      const seen = new Set<string>();
      const list = items.filter((it) => m(it.title)).filter((it) => { const k = headlineId(it.title); if (seen.has(k)) return false; seen.add(k); return true; });
      return { id: a.id, keyword: a.keyword, terms: alertTerms(String(a.keyword)).map((t) => t.replace(/^!/, '')), total: list.length, articles: list.slice(0, 15) };
    });
    return { matches };
  });

  r.delete('/news/alerts/:id', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    await db()`delete from keyword_alerts where id = ${uuid(ctx.params.id, 'id')} and user_id = ${u.id}`;
    return { ok: true };
  });

  // Research folders & saved articles
  r.get('/news/library', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const sql = db();
    const folders = await sql`select id, name, created_at from research_folders where user_id = ${u.id} order by name`;
    const saved = await sql`select id, folder_id, article_id, article, note, created_at from saved_articles where user_id = ${u.id} order by created_at desc`;
    return { folders, saved };
  });
  r.post('/news/folders', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const [row] = await db()`insert into research_folders (user_id, name) values (${u.id}, ${str(ctx.body.name, 'Folder name', { min: 1, max: 80 })}) returning id, name, created_at`;
    return { folder: row };
  });
  r.delete('/news/folders/:id', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    await db()`delete from research_folders where id = ${uuid(ctx.params.id, 'id')} and user_id = ${u.id}`;
    return { ok: true };
  });
  r.post('/news/saved', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    const a = ctx.body.article ?? {};
    const article = {
      id: str(a.id, 'article.id', { max: 64 }), title: str(a.title, 'article.title', { max: 500 }),
      link: /^https?:\/\//.test(a.link) ? String(a.link).slice(0, 2000) : '', source: str(a.source, 'source', { optional: true, max: 120 }),
      desk: str(a.desk, 'desk', { optional: true, max: 40 }), lang: str(a.lang, 'lang', { optional: true, max: 4 }),
      publishedAt: str(a.publishedAt, 'publishedAt', { optional: true, max: 40 }),
      summary: Array.isArray(a.summary) ? a.summary.slice(0, 3).map((s: unknown) => String(s).slice(0, 400)) : [],
      whyItMatters: str(a.whyItMatters, 'whyItMatters', { optional: true, max: 1000 }),
    };
    const folderId = ctx.body.folderId ? uuid(ctx.body.folderId, 'folderId') : null;
    const sql = db();
    if (folderId) {
      const [f] = await sql`select 1 from research_folders where id = ${folderId} and user_id = ${u.id}`;
      if (!f) throw new HttpError(404, 'Folder not found');
    }
    const [row] = await sql`insert into saved_articles (user_id, folder_id, article_id, article, note)
      values (${u.id}, ${folderId}, ${article.id}, ${sql.json(article as any)}, ${str(ctx.body.note, 'Note', { optional: true, max: 2000 })})
      on conflict (user_id, article_id) do update set folder_id = excluded.folder_id, note = excluded.note
      returning id, folder_id, article_id, article, note, created_at`;
    return { saved: row };
  });
  r.delete('/news/saved/:id', async (ctx) => {
    const u = await requireFeature(ctx, gate);
    await db()`delete from saved_articles where id = ${uuid(ctx.params.id, 'id')} and user_id = ${u.id}`;
    return { ok: true };
  });
}
