import { db } from '../lib/db.js';
import { isUuid, type Router } from '../lib/http.js';
import { requireUser } from '../lib/auth.js';
import { checkNoonReminderFor } from './reports.js';
import { maybeRunKeywordAlerts } from '../lib/alerts.js';
import { maybeAutoCloseShifts } from '../lib/shifts.js';

export function notificationRoutes(r: Router) {
  r.get('/notifications', async (ctx) => {
    const u = requireUser(ctx);
    const sql = db();
    const rows = await sql`select id, title, body, kind, link, read_at, created_at from notifications
      where user_id = ${u.id} order by created_at desc limit 50`;
    const [{ unread }] = await sql`select count(*)::int as unread from notifications where user_id = ${u.id} and read_at is null`;
    return { notifications: rows, unread };
  });

  r.post('/notifications/read', async (ctx) => {
    const u = requireUser(ctx);
    const sql = db();
    const ids: string[] = Array.isArray(ctx.body.ids) ? ctx.body.ids.filter(isUuid) : [];
    if (ctx.body.all) await sql`update notifications set read_at = now() where user_id = ${u.id} and read_at is null`;
    else if (ids.length) await sql`update notifications set read_at = now() where user_id = ${u.id} and id in ${sql(ids)}`;
    return { ok: true };
  });

  r.delete('/notifications', async (ctx) => {
    const u = requireUser(ctx);
    await db()`delete from notifications where user_id = ${u.id} and read_at is not null`;
    return { ok: true };
  });

  // Client poll: triggers the timezone-aware 12 PM reminder for the signed-in employee.
  r.post('/notifications/check-reminder', async (ctx) => {
    const u = requireUser(ctx);
    const created = u.role === 'employee' ? await checkNoonReminderFor(u.id) : false;
    // While anyone has the app open, keyword alerts also run here (at most once per 10 min overall).
    await maybeRunKeywordAlerts(10).catch((e) => console.error('[alerts]', (e as Error).message));
    await maybeAutoCloseShifts();
    return { created };
  });
}
