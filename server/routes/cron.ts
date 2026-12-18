import { timingSafeEqual } from 'node:crypto';
import { db } from '../lib/db.js';
import { HttpError, oneOf, type Ctx, type Router } from '../lib/http.js';
import { getBriefing, refreshNews } from '../lib/news.js';
import { runNoonReminders } from './reports.js';
import { runKeywordAlerts } from '../lib/alerts.js';
import { autoCloseShifts } from '../lib/shifts.js';
import { FUN_SLOTS, runFunDialogue } from '../lib/funDialogues.js';
import { runFestivalGreetings } from '../lib/festivals.js';

function assertCron(ctx: Ctx) {
  const secret = process.env.CRON_SECRET;
  const given = String(ctx.req.headers.authorization || '');
  const expected = `Bearer ${secret}`;
  if (!secret || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    throw new HttpError(401, 'Unauthorized cron call');
  }
}

export function cronRoutes(r: Router) {
  r.get('/cron/briefing', async (ctx) => {
    assertCron(ctx);
    const slot = oneOf(ctx.query.get('slot'), 'slot', ['morning', 'evening'] as const);
    const out: Record<string, boolean> = {};
    for (const lang of ['en', 'ta'] as const) {
      await refreshNews(lang, true).catch(() => {});
      out[lang] = !!(await getBriefing(slot, lang, { generate: true }).catch(() => null));
    }
    const festival = await runFestivalGreetings().catch(() => 0);
    return { slot, generated: out, festival };
  });

  // Keyword news alerts → bell + device push. Call every ~15 minutes (see .github/workflows/alerts.yml).
  r.get('/cron/news-alerts', async (ctx) => {
    assertCron(ctx);
    await Promise.all((['en', 'ta'] as const).map((l) => refreshNews(l).catch(() => null)));
    const alerts = await runKeywordAlerts();
    await db()`insert into news_meta (key, fetched_at) values ('alerts:last_run', now()) on conflict (key) do update set fetched_at = now()`;
    const festival = await runFestivalGreetings().catch(() => 0);
    return { alerts, festival };
  });

  r.get('/cron/noon-reminders', async (ctx) => {
    assertCron(ctx);
    return { sent: await runNoonReminders(), festival: await runFestivalGreetings().catch(() => 0) };
  });

  // Festival / holiday greetings to everyone (also runs from the other cron jobs and on app open).
  r.get('/cron/festival-greetings', async (ctx) => {
    assertCron(ctx);
    return { sent: await runFestivalGreetings() };
  });

  // Daily shift auto-off (default 6 PM). Request paths also close due shifts lazily.
  r.get('/cron/shift-auto-off', async (ctx) => {
    assertCron(ctx);
    return { closed: await autoCloseShifts() };
  });

  // Comedy dialogue breaks at 10 AM, 12 PM, 3 PM and 6 PM IST (slot = 24h hour).
  r.get('/cron/fun-dialogue', async (ctx) => {
    assertCron(ctx);
    const slot = oneOf(ctx.query.get('slot'), 'slot', FUN_SLOTS);
    return await runFunDialogue(slot);
  });
}
