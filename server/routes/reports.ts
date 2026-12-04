import { db } from '../lib/db.js';
import { HttpError, dateStr, int, monthStr, str, uuid, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { currentMonth, dateIn, hourIn, monthRange, APP_TZ } from '../lib/time.js';
import { leadershipIds, notify } from '../lib/notify.js';

const REPORT_SELECT = `r.id, r.user_id, u.name as user_name, r.report_date, r.updated_status, r.progress, r.description, r.notes, r.task_ids, r.created_at, r.updated_at`;

/** Timezone-aware 12:00 PM reminder for one employee (idempotent per day via dedupe key). */
export async function checkNoonReminderFor(userId: string): Promise<boolean> {
  const sql = db();
  const [u] = await sql`select id, timezone, role, status from users where id = ${userId}`;
  if (!u || u.role !== 'employee' || u.status !== 'active') return false;
  const tz = u.timezone || APP_TZ;
  if (hourIn(tz) < 12) return false;
  const today = dateIn(tz);
  const [has] = await sql`select 1 from reports where user_id = ${userId} and report_date = ${today}`;
  if (has) return false;
  const n = await notify([userId], {
    title: '⏰ 12:00 PM progress report due',
    body: "You haven't submitted today's progress report yet.",
    kind: 'reminder', link: '/crm/reports', dedupeKey: `noon:${today}`,
  });
  return n > 0;
}

export async function runNoonReminders(): Promise<number> {
  const rows = await db()`select id from users where role = 'employee' and status = 'active'`;
  let sent = 0;
  for (const r of rows) if (await checkNoonReminderFor(r.id as string)) sent++;
  return sent;
}

export function reportRoutes(r: Router) {
  r.get('/reports/today', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'reports' });
    const today = dateIn(u.timezone);
    const rows = await db().unsafe(`select ${REPORT_SELECT} from reports r join users u on u.id = r.user_id where r.user_id = $1 and r.report_date = $2`, [u.id, today]);
    return { date: today, report: rows[0] ?? null, dueHour: 12, pastDue: hourIn(u.timezone) >= 12 && !rows[0] };
  });

  r.put('/reports/today', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'reports' });
    const today = dateIn(u.timezone);
    const sql = db();
    const taskIds: string[] = Array.isArray(ctx.body.taskIds) ? ctx.body.taskIds.slice(0, 20).map((t: unknown) => uuid(t, 'taskId')) : [];
    if (taskIds.length) {
      const [{ n }] = await sql`select count(*)::int as n from tasks where id in ${sql(taskIds)} and assignee_id = ${u.id}`;
      if (n !== taskIds.length) throw new HttpError(400, 'You can only link your own tasks');
    }
    const status = str(ctx.body.updatedStatus, 'Updated Status', { min: 2, max: 300 });
    const description = str(ctx.body.description, 'Brief Description', { min: 5, max: 4000 });
    const notes = str(ctx.body.notes, 'Additional Notes', { optional: true, max: 4000 });
    const progress = int(ctx.body.progress, 'Overall Progress', 0, 100);
    const [saved] = await sql`insert into reports (user_id, report_date, updated_status, progress, description, notes, task_ids)
      values (${u.id}, ${today}, ${status}, ${progress}, ${description}, ${notes}, ${sql.json(taskIds)})
      on conflict (user_id, report_date) do update set updated_status = excluded.updated_status, progress = excluded.progress,
        description = excluded.description, notes = excluded.notes, task_ids = excluded.task_ids, updated_at = now()
      returning (xmax = 0) as first_submit`;
    if (saved?.firstSubmit) {
      // Tell leadership the first time each day an employee files their report.
      const leaders = (await leadershipIds()).filter((id) => id !== u.id);
      await notify(leaders, {
        title: `📝 ${u.name} submitted the 12 PM report`,
        body: `${progress}% · ${status}`,
        kind: 'report', link: `/crm/reports?date=${today}`, dedupeKey: `report:${u.id}:${today}`,
      });
    }
    // Mark today's reminder as read once submitted.
    await sql`update notifications set read_at = now() where user_id = ${u.id} and dedupe_key = ${`noon:${today}:${u.id}`} and read_at is null`;
    return { ok: true, date: today };
  });

  r.get('/reports', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'reports', employee: 'reports' });
    const sql = db();
    const date = dateStr(ctx.query.get('date'), 'date', true);
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const q = ctx.query.get('userId');
    const userId = u.role === 'employee' ? u.id : q ? uuid(q, 'userId') : null;
    const { start, end } = monthRange(month);
    const params: unknown[] = date ? [date, date] : [start, end];
    let where = `r.report_date between $1 and $2`;
    if (userId) { params.push(userId); where += ` and r.user_id = $3`; }
    const rows = await sql.unsafe(`select ${REPORT_SELECT} from reports r join users u on u.id = r.user_id where ${where} order by r.report_date desc, u.name`, params as any[]);
    return { reports: rows };
  });

  // Who has / hasn't submitted for a day (Admin).
  r.get('/reports/status', async (ctx) => {
    await requireFeature(ctx, { admin: 'reports' });
    const date = dateStr(ctx.query.get('date'), 'date', true) ?? dateIn(APP_TZ);
    const rows = await db()`select u.id, u.name, u.department, u.timezone, r.id as report_id, r.progress, r.updated_status, r.created_at as submitted_at
      from users u left join reports r on r.user_id = u.id and r.report_date = ${date}
      where u.role = 'employee' and u.status = 'active' order by (r.id is null) desc, u.name`;
    return { date, employees: rows };
  });
}
