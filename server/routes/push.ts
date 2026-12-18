import { db } from '../lib/db.js';
import { HttpError, str, type Router } from '../lib/http.js';
import { requireUser } from '../lib/auth.js';
import { isAllowedPushEndpoint, pushConfigured, sendPush, vapidPublicKey } from '../lib/push.js';

const MAX_DEVICES = 10;

async function prefsFor(userId: string) {
  const [p] = await db()`select work, reports, news, fun from notification_prefs where user_id = ${userId}`;
  return { work: p?.work ?? true, reports: p?.reports ?? true, news: p?.news ?? true, fun: p?.fun ?? true };
}

export function pushRoutes(r: Router) {
  r.get('/push/config', async (ctx) => {
    const u = requireUser(ctx);
    const [{ n }] = await db()`select count(*)::int as n from push_subscriptions where user_id = ${u.id}`;
    return { enabled: pushConfigured(), publicKey: vapidPublicKey(), devices: n, prefs: await prefsFor(u.id) };
  });

  r.post('/push/subscribe', async (ctx) => {
    const u = requireUser(ctx);
    if (!pushConfigured()) throw new HttpError(503, 'Push notifications are not configured on the server (VAPID keys).');
    const sub = (ctx.body.subscription ?? {}) as any;
    const endpoint = str(sub.endpoint, 'endpoint', { max: 1000 });
    const p256dh = str(sub.keys?.p256dh, 'p256dh', { max: 200 });
    const auth = str(sub.keys?.auth, 'auth', { max: 100 });
    if (!isAllowedPushEndpoint(endpoint)) throw new HttpError(400, 'Unsupported push service');
    const ua = String(ctx.req.headers['user-agent'] ?? '').slice(0, 300);
    const sql = db();
    // A device belongs to whoever signed in on it last.
    await sql`insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
      values (${u.id}, ${endpoint}, ${p256dh}, ${auth}, ${ua})
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, created_at = now()`;
    await sql`delete from push_subscriptions where id in (
      select id from push_subscriptions where user_id = ${u.id} order by created_at desc offset ${MAX_DEVICES})`;
    return { ok: true };
  });

  r.post('/push/unsubscribe', async (ctx) => {
    const u = requireUser(ctx);
    const endpoint = str(ctx.body.endpoint, 'endpoint', { max: 1000 });
    await db()`delete from push_subscriptions where endpoint = ${endpoint} and user_id = ${u.id}`;
    return { ok: true };
  });

  r.put('/push/prefs', async (ctx) => {
    const u = requireUser(ctx);
    const cur = await prefsFor(u.id);
    const b = ctx.body as Record<string, unknown>;
    const next = {
      work: typeof b.work === 'boolean' ? b.work : cur.work,
      reports: typeof b.reports === 'boolean' ? b.reports : cur.reports,
      news: typeof b.news === 'boolean' ? b.news : cur.news,
      fun: typeof b.fun === 'boolean' ? b.fun : cur.fun,
    };
    await db()`insert into notification_prefs (user_id, work, reports, news, fun) values (${u.id}, ${next.work}, ${next.reports}, ${next.news}, ${next.fun})
      on conflict (user_id) do update set work = excluded.work, reports = excluded.reports, news = excluded.news, fun = excluded.fun, updated_at = now()`;
    return { prefs: next };
  });

  r.post('/push/test', async (ctx) => {
    const u = requireUser(ctx);
    if (!pushConfigured()) throw new HttpError(503, 'Push notifications are not configured on the server (VAPID keys).');
    const sent = await sendPush([u.id], {
      title: '✅ Prosmack notifications are on',
      body: 'You will get work, 12 PM report and news keyword alerts on this device.',
      url: '/account', kind: 'test', tag: `test:${Date.now()}`,
    }, { ignorePrefs: true });
    if (!sent) {
      const [{ n }] = await db()`select count(*)::int as n from push_subscriptions where user_id = ${u.id}`;
      throw n
        ? new HttpError(502, 'Your device is registered, but the push service did not accept the test. Turn notifications off and on again on this device.')
        : new HttpError(404, 'No device is registered for notifications yet. Turn them on first.');
    }
    return { sent };
  });
}
