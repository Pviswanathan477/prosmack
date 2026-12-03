import { db } from '../lib/db.js';
import { HttpError, monthStr, oneOf, sendFile, uuid, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { currentMonth, dateIn, monthRange } from '../lib/time.js';
import { toCsv } from '../lib/csv.js';

const MODES = ['office', 'remote', 'field'] as const;

export async function attendanceForMonth(month: string, userId: string | null) {
  const sql = db();
  const { start, end } = monthRange(month);
  return sql`select a.id, a.user_id, u.name as user_name, a.work_date, a.mode, a.login_at, a.logoff_at,
      coalesce(a.duration_minutes, case when a.logoff_at is null then floor(extract(epoch from (now() - a.login_at)) / 60)::int end) as duration_minutes
    from attendance a join users u on u.id = a.user_id
    where a.work_date between ${start} and ${end} ${userId ? sql`and a.user_id = ${userId}` : sql``}
    order by a.work_date, u.name, a.login_at`;
}

export function attendanceRoutes(r: Router) {
  r.get('/attendance/current', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    const sql = db();
    const [open] = await sql`select id, work_date, mode, login_at from attendance where user_id = ${u.id} and logoff_at is null`;
    const today = dateIn(u.timezone);
    const [{ minutes }] = await sql`select coalesce(sum(coalesce(duration_minutes, floor(extract(epoch from (now() - login_at))/60)::int)),0)::int as minutes
      from attendance where user_id = ${u.id} and work_date = ${today}`;
    return { open: open ?? null, today, todayMinutes: minutes };
  });

  r.post('/attendance/login', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    const mode = oneOf(ctx.body.mode, 'mode', MODES);
    const sql = db();
    try {
      const [row] = await sql`insert into attendance (user_id, work_date, mode) values (${u.id}, ${dateIn(u.timezone)}, ${mode}) returning id, login_at`;
      await audit(ctx, 'attendance.login', u.loginId, { mode });
      return { id: row.id, loginAt: row.loginAt };
    } catch (e: any) {
      if (e?.code === '23505') throw new HttpError(409, 'You already have an open shift. Log off first.');
      throw e;
    }
  });

  r.post('/attendance/logoff', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    const sql = db();
    const [row] = await sql`update attendance set logoff_at = now(),
        duration_minutes = greatest(0, floor(extract(epoch from (now() - login_at)) / 60))::int
      where user_id = ${u.id} and logoff_at is null returning id, duration_minutes`;
    if (!row) throw new HttpError(409, 'No open shift to log off');
    await audit(ctx, 'attendance.logoff', u.loginId, { minutes: row.durationMinutes });
    return { id: row.id, durationMinutes: row.durationMinutes };
  });

  r.get('/attendance', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const q = ctx.query.get('userId');
    const userId = u.role === 'employee' ? u.id : q ? uuid(q, 'userId') : null;
    return { month, records: await attendanceForMonth(month, userId) };
  });

  r.get('/attendance/export', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'exports' });
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const q = ctx.query.get('userId');
    const userId = u.role === 'employee' ? u.id : q ? uuid(q, 'userId') : null;
    const rows = await attendanceForMonth(month, userId);
    const csv = toCsv(['Date', 'Employee', 'Mode', 'Login (UTC)', 'Logoff (UTC)', 'Duration (min)', 'Duration (h)'],
      rows.map((r: any) => [r.workDate, r.userName, r.mode, r.loginAt, r.logoffAt ?? '', r.durationMinutes ?? '', r.durationMinutes ? (r.durationMinutes / 60).toFixed(2) : '']));
    await audit(ctx, 'export.attendance_csv', month);
    sendFile(ctx, `prosmack-attendance-${month}.csv`, 'text/csv; charset=utf-8', csv);
  });
}
