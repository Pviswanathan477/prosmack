import { db, type Sql } from './db.js';
import { ACTIVE_TASK_STATUSES } from '../../shared/types.js';

export async function notify(
  userIds: string[],
  n: { title: string; body?: string; kind?: string; link?: string | null; dedupeKey?: string },
  sql: Sql = db(),
) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  for (const uid of ids) {
    const key = n.dedupeKey ? `${n.dedupeKey}:${uid}` : null;
    await sql`insert into notifications (user_id, title, body, kind, link, dedupe_key)
      values (${uid}, ${n.title}, ${n.body ?? ''}, ${n.kind ?? 'info'}, ${n.link ?? null}, ${key})
      on conflict (dedupe_key) do nothing`;
  }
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
