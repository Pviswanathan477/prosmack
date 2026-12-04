import { db, type Sql } from './db.js';
import { sendPush } from './push.js';
import { ACTIVE_TASK_STATUSES } from '../../shared/types.js';

/**
 * Create in-app (bell) notifications and push them to the recipients' devices.
 * Returns how many users actually received a new notification (dedupe-aware).
 * `pushUrl` lets a push open somewhere other than the in-app link (e.g. a news article).
 */
export async function notify(
  userIds: string[],
  n: { title: string; body?: string; kind?: string; link?: string | null; dedupeKey?: string; pushUrl?: string },
  sql: Sql = db(),
): Promise<number> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return 0;
  // One statement for all recipients (dedupe key is per user: "<key>:<userId>").
  const rows = await sql`insert into notifications (user_id, title, body, kind, link, dedupe_key)
    select uid, ${n.title}, ${n.body ?? ''}, ${n.kind ?? 'info'}, ${n.link ?? null},
      case when ${n.dedupeKey ?? null}::text is null then null else ${n.dedupeKey ?? null}::text || ':' || uid::text end
    from unnest(${ids as any}::uuid[]) as uid
    on conflict (dedupe_key) do nothing returning user_id`;
  const created = rows.map((r: any) => r.userId as string);
  if (created.length) {
    // Push uses its own connection so it never runs inside the caller's transaction.
    await sendPush(created, { title: n.title, body: n.body, url: n.pushUrl ?? n.link, kind: n.kind, tag: n.dedupeKey })
      .catch((e) => console.error('[push] failed', (e as Error).message));
  }
  return created.length;
}

/** All active Admins, Developers, Team Leads and Team Managers. */
export async function leadershipIds(sql: Sql = db()): Promise<string[]> {
  const rows = await sql`select id from users where status = 'active'
    and (role in ('admin','developer') or team_role in ('team_lead','team_manager'))`;
  return rows.map((r: any) => r.id);
}

export async function activeTaskCount(userId: string, sql: Sql = db()): Promise<number> {
  const [r] = await sql`select count(*)::int as n from tasks where assignee_id = ${userId} and status in ${sql(ACTIVE_TASK_STATUSES)}`;
  return r.n as number;
}

/** When an employee drops to 0 active projects, tell the leadership they are Available. */
export async function notifyIfAvailable(userId: string, sql: Sql = db()) {
  const n = await activeTaskCount(userId, sql);
  if (n !== 0) return;
  const [u] = await sql`select name, role from users where id = ${userId}`;
  if (!u || u.role !== 'employee') return;
  const recipients = (await leadershipIds(sql)).filter((id) => id !== userId);
  await notify(recipients, {
    title: `${u.name} is Available`,
    body: `${u.name} now has 0 active projects and can take new work.`,
    kind: 'available',
    link: '/crm/tasks',
    dedupeKey: `available:${userId}:${Date.now()}`,
  }, sql);
}
