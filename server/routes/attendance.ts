import { db } from '../lib/db.js';
import { HttpError, monthStr, oneOf, sendFile, uuid, type Router } from '../lib/http.js';
import { requireFeature, type SessionUser } from '../lib/auth.js';
import { autoCloseShifts, cutoffLabel, getShiftSettings, isHHMM, maybeAutoCloseShifts, pastCutoff, saveShiftSettings, type ShiftSettings } from '../lib/shifts.js';
import { notify } from '../lib/notify.js';
import { audit } from '../lib/audit.js';
import { currentMonth, dateIn, monthRange } from '../lib/time.js';
import { toCsv } from '../lib/csv.js';

const MODES = ['office', 'remote', 'field'] as const;

export async function attendanceForMonth(month: string, userId: string | null) {
  const sql = db();
  const { start, end } = monthRange(month);
  return sql`select a.id, a.user_id, u.name as user_name, a.work_date, a.mode, a.login_at, a.logoff_at, a.closed_by,
      coalesce(a.duration_minutes, case when a.logoff_at is null then floor(extract(epoch from (now() - a.login_at)) / 60)::int end) as duration_minutes
    from attendance a join users u on u.id = a.user_id
    where a.work_date between ${start} and ${end} ${userId ? sql`and a.user_id = ${userId}` : sql``}
    order by a.work_date, u.name, a.login_at`;
}

/** Why this user can't start a shift right now (null = allowed). Developers are never blocked. */
async function loginBlock(u: SessionUser, s?: ShiftSettings): Promise<string | null> {
  if (u.role === 'developer') return null;
  s ??= await getShiftSettings();
  if (!s.loginEnabled && u.role === 'employee') return 'Shift login has been turned off by Admin.';
  if (pastCutoff(s, u.timezone)) return `Shift login is closed after ${cutoffLabel(s.cutoff)}. It opens again tomorrow.`;
  return null;
}

const ADMIN_ONLY = { admin: 'attendance' } as const;
async function requireShiftAdmin(ctx: Parameters<typeof requireFeature>[0]) {
  const u = await requireFeature(ctx, ADMIN_ONLY);
  if (u.role === 'employee') throw new HttpError(403, 'Admins only');
  return u;
}

export function attendanceRoutes(r: Router) {
  r.get('/attendance/current', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    await maybeAutoCloseShifts();
    const sql = db();
    const s = await getShiftSettings();
    const [open] = await sql`select id, work_date, mode, login_at from attendance where user_id = ${u.id} and logoff_at is null`;
    const today = dateIn(u.timezone);
    const [{ minutes }] = await sql`select coalesce(sum(coalesce(duration_minutes, floor(extract(epoch from (now() - login_at))/60)::int)),0)::int as minutes
      from attendance where user_id = ${u.id} and work_date = ${today}`;
    const blocked = await loginBlock(u, s);
    return { open: open ?? null, today, todayMinutes: minutes,
      controls: { loginEnabled: s.loginEnabled, autoOff: s.autoOff, cutoff: s.cutoff, cutoffLabel: cutoffLabel(s.cutoff), loginBlocked: blocked } };
  });

  r.post('/attendance/login', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'attendance', admin: 'attendance' });
    const mode = oneOf(ctx.body.mode, 'mode', MODES);
    await maybeAutoCloseShifts();
    const blocked = await loginBlock(u);
    if (blocked) throw new HttpError(403, blocked, 'SHIFT_LOGIN_CLOSED');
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
    await maybeAutoCloseShifts();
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

  // ── Admin shift controls ────────────────────────────────────────────────
  r.get('/attendance/controls', async (ctx) => {
    await requireShiftAdmin(ctx);
    await maybeAutoCloseShifts();
    const settings = await getShiftSettings(true);
    const open = await db()`select a.id, a.user_id, u.name as user_name, a.mode, a.login_at
      from attendance a join users u on u.id = a.user_id where a.logoff_at is null order by a.login_at`;
    return { settings: { ...settings, cutoffLabel: cutoffLabel(settings.cutoff) }, open };
  });

  r.put('/attendance/controls', async (ctx) => {
    const u = await requireShiftAdmin(ctx);
    const cur = await getShiftSettings(true);
    const b = ctx.body ?? {};
    if (b.cutoff !== undefined && !isHHMM(b.cutoff)) throw new HttpError(400, 'cutoff must be HH:MM (24-hour)');
    const next: ShiftSettings = {
      loginEnabled: typeof b.loginEnabled === 'boolean' ? b.loginEnabled : cur.loginEnabled,
      autoOff: typeof b.autoOff === 'boolean' ? b.autoOff : cur.autoOff,
      cutoff: b.cutoff ?? cur.cutoff,
    };
    await saveShiftSettings(next, u.id);
    await audit(ctx, 'attendance.controls', 'shift', { ...next });
    // Applying a new/earlier cut-off closes anything already past it.
    const closed = await autoCloseShifts();
    return { settings: { ...next, cutoffLabel: cutoffLabel(next.cutoff) }, closed };
  });

  // End one employee's open shift (id) or everyone's (all: true) right now.
  r.post('/attendance/end-shift', async (ctx) => {
    const u = await requireShiftAdmin(ctx);
    const sql = db();
    const all = ctx.body?.all === true;
    const id = all ? null : uuid(ctx.body?.id, 'id');
    const rows = await sql`update attendance set logoff_at = now(), closed_by = 'admin',
        duration_minutes = greatest(0, floor(extract(epoch from (now() - login_at)) / 60))::int
      where logoff_at is null ${id ? sql`and id = ${id}` : sql``}
      returning id, user_id, duration_minutes`;
    if (!all && !rows.length) throw new HttpError(409, 'That shift has already ended');
    for (const row of rows as any[]) {
      if (row.userId === u.id) continue;
      await notify([row.userId], { title: 'Your shift was ended by Admin', body: `${u.name} logged off your shift.`,
        kind: 'info', link: '/attendance', dedupeKey: `shift-admin:${row.id}` }).catch(() => 0);
    }
    await audit(ctx, 'attendance.end_shift', all ? 'all' : id!, { count: rows.length });
    return { ended: rows.length };
  });
}
