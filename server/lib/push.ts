import webpush from 'web-push';
import { db, type Sql } from './db.js';

/**
 * Web Push (VAPID). Delivers notifications to installed PWAs / browsers on PC and phone,
 * even when the app is closed. Keys come only from server env vars.
 */
export type PushCategory = 'work' | 'reports' | 'news' | 'fun';
export const PUSH_CATEGORIES: PushCategory[] = ['work', 'reports', 'news', 'fun'];

export function categoryOf(kind: string | undefined): PushCategory {
  if (kind === 'news') return 'news';
  if (kind === 'fun') return 'fun';
  if (kind === 'reminder' || kind === 'report') return 'reports';
  return 'work';
}

let configured: boolean | null = null;
export function pushConfigured(): boolean {
  if (configured !== null) return configured;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return (configured = false);
  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', pub, priv);
    configured = true;
  } catch (e) {
    console.error('[push] invalid VAPID configuration:', (e as Error).message);
    configured = false;
  }
  return configured;
}

export function vapidPublicKey(): string | null {
  return pushConfigured() ? process.env.VAPID_PUBLIC_KEY! : null;
}

/** Only real browser push services may be stored as endpoints (prevents SSRF via the push sender). */
const PUSH_HOST_SUFFIXES = ['googleapis.com', 'push.apple.com', 'mozilla.com', 'mozaws.net', 'notify.windows.com'];
export function isAllowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    if (u.protocol !== 'https:' || u.port) return false;
    return PUSH_HOST_SUFFIXES.some((s) => u.hostname === s || u.hostname.endsWith(`.${s}`));
  } catch { return false; }
}

export interface PushPayload { title: string; body?: string; url?: string | null; kind?: string; tag?: string; }

/** Push to every registered device of the given users, honouring each user's category preferences. */
export async function sendPush(userIds: string[], p: PushPayload, opts: { ignorePrefs?: boolean } = {}, sql: Sql = db()): Promise<number> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!pushConfigured() || !ids.length) return 0;
  const cat = categoryOf(p.kind);
  const subs = await sql`
    select s.id, s.endpoint, s.p256dh, s.auth
    from push_subscriptions s
    join users u on u.id = s.user_id and u.status = 'active'
    left join notification_prefs np on np.user_id = s.user_id
    where s.user_id in ${sql(ids)}
      and (${!!opts.ignorePrefs} or coalesce(
        case ${cat} when 'work' then np.work when 'reports' then np.reports when 'fun' then np.fun else np.news end, true))`;
  if (!subs.length) return 0;
  const payload = JSON.stringify({ title: p.title, body: p.body ?? '', url: p.url || '/', tag: p.tag, kind: p.kind ?? 'info' });
  let sent = 0;
  await Promise.allSettled(subs.map(async (s: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        payload,
        { TTL: 12 * 60 * 60, urgency: cat === 'news' || cat === 'fun' ? 'normal' : 'high', timeout: 8000 },
      );
      sent++;
      await sql`update push_subscriptions set last_success_at = now() where id = ${s.id}`;
    } catch (e: any) {
      // 404/410: the browser dropped this subscription — forget it.
      if (e?.statusCode === 404 || e?.statusCode === 410) await sql`delete from push_subscriptions where id = ${s.id}`;
      else console.error('[push] send failed', e?.statusCode ?? '', String(e?.body ?? e?.message ?? '').slice(0, 200));
    }
  }));
  return sent;
}
