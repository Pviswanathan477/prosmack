import { db } from '../lib/db.js';
import { HttpError, monthStr, oneOf, sendFile, uuid, type Router } from '../lib/http.js';
import { requireFeature, type SessionUser } from '../lib/auth.js';
import { canEditAttendance, isTeamLead } from '../../shared/types.js';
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
      coalesce(a.duration_minutes, case when a.logoff_at is null then floor(extract(epoch from (now() - a.login_at)) / 60)::int end) as duration_minutes,
      e.name as edited_by_name, a.edited_at
    from attendance a join users u on u.id = a.user_id left join users e on e.id = a.edited_by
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
const ATTENDANCE = { employee: 'attendance', admin: 'attendance' } as const;

/** Admins, Developers and Team Leads/Managers may correct attendance records. */
async function requireAttendanceEditor(ctx: Parameters<typeof requireFeature>[0]) {
  const u = await requireFeature(ctx, ATTENDANCE);
  if (!canEditAttendance(u)) throw new HttpError(403, 'Only Admins and Team Leads can edit attendance', 'FORBIDDEN');
  return u;
}

/** Team Leads may only edit regular employees' records, and never their own. */
async function editableTarget(u: SessionUser, userId: string) {
  const [t] = await db()`select id, name, role, timezone, status from users where id = ${userId}`;
  if (!t) throw new HttpError(404, 'Employee not found');
  if (isTeamLead(u)) {
    if (t.id === u.id) throw new HttpError(403, 'Team Leads cannot edit their own attendance. Ask an Admin.', 'FORBIDDEN');
    if (t.role !== 'employee') throw new HttpError(403, 'Team Leads can only edit employee attendance', 'FORBIDDEN');
  }
  return t as { id: string; name: string; role: string; timezone: string; status: string };
}

function isoTime(v: unknown, field: string): Date {
  const d = typeof v === 'string' ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) throw new HttpError(400, `${field} must be a valid date and time`);
  return d;
}

/** Validate in/out times for a manual edit. logoffAt null = shift still open. */
function checkTimes(loginAt: Date, logoffAt: Date | null) {
  const now = Date.now() + 60_000;
  if (loginAt.getTime() > now) throw new HttpError(400, 'In time cannot be in the future');
  if (logoffAt) {
    if (logoffAt.getTime() > now) throw new HttpError(400, 'Out time cannot be in the future');
    if (logoffAt <= loginAt) throw new HttpError(400, 'Out time must be after the in time');
    if (logoffAt.getTime() - loginAt.getTime() > 24 * 3600_000) throw new HttpError(400, 'A shift cannot be longer than 24 hours');
  }
}

async function assertNoOverlap(userId: string, loginAt: Date, logoffAt: Date | null, exceptId: string | null) {
  const end = logoffAt ?? new Date();
  const [clash] = await db()`select id from attendance where user_id = ${userId}
      ${exceptId ? db()`and id <> ${exceptId}` : db()``}
      and login_at < ${end} and coalesce(logoff_at, now()) > ${loginAt} limit 1`;
  if (clash) throw new HttpError(409, 'These times overlap another shift for this employee');
}

function fmtLocal(d: Date | null, tz: string) {
  if (!d) return 'on shift';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(d);
}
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
    const userId = !canEditAttendance(u) ? u.id : q ? uuid(q, 'userId') : null;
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

  // ── Corrections by Admins and Team Leads ─────────────────────────────────
  // People whose attendance this user can view and edit (Team Leads see employees, not Admins).
  r.get('/attendance/people', async (ctx) => {
    const u = await requireAttendanceEditor(ctx);
    const rows = await db()`select id, name from users where role = 'employee' and status = 'active' order by name`;
    return { users: isTeamLead(u) ? rows.filter((r: any) => r.id !== u.id) : rows };
  });

  // Add a missed shift for an employee.
  r.post('/attendance/records', async (ctx) => {
    const u = await requireAttendanceEditor(ctx);
    const b = ctx.body ?? {};
    const target = await editableTarget(u, uuid(b.userId, 'userId'));
    const mode = oneOf(b.mode, 'mode', MODES);
    const loginAt = isoTime(b.loginAt, 'In time');
    const logoffAt = b.logoffAt == null || b.logoffAt === '' ? null : isoTime(b.logoffAt, 'Out time');
    if (!logoffAt) throw new HttpError(400, 'Out time is required when adding a shift');
    checkTimes(loginAt, logoffAt);
    await assertNoOverlap(target.id, loginAt, logoffAt, null);
    const sql = db();
    const [row] = await sql`insert into attendance (user_id, work_date, mode, login_at, logoff_at, duration_minutes, edited_by, edited_at)
      values (${target.id}, ${dateIn(target.timezone, loginAt)}, ${mode}, ${loginAt}, ${logoffAt},
        ${Math.floor((logoffAt.getTime() - loginAt.getTime()) / 60_000)}, ${u.id}, now())
      returning id, work_date, duration_minutes`;
    if (target.id !== u.id) {
      await notify([target.id], { title: 'Attendance added for you', kind: 'info', link: '/attendance',
        body: `${u.name} added a ${mode} shift: ${fmtLocal(loginAt, target.timezone)} → ${fmtLocal(logoffAt, target.timezone)}.` }).catch(() => 0);
    }
    await audit(ctx, 'attendance.add', row.id, { userId: target.id, mode, loginAt, logoffAt });
    return { id: row.id, workDate: row.workDate, durationMinutes: row.durationMinutes };
  });

  // Correct the mode and in/out times of an existing shift.
  r.patch('/attendance/records/:id', async (ctx) => {
    const u = await requireAttendanceEditor(ctx);
    const id = uuid(ctx.params.id, 'id');
    const sql = db();
    const [cur] = await sql`select id, user_id, mode, login_at, logoff_at from attendance where id = ${id}`;
    if (!cur) throw new HttpError(404, 'Attendance record not found');
    const target = await editableTarget(u, cur.userId);
    const b = ctx.body ?? {};
    const mode = b.mode === undefined ? cur.mode : oneOf(b.mode, 'mode', MODES);
    const loginAt = b.loginAt === undefined ? new Date(cur.loginAt) : isoTime(b.loginAt, 'In time');
    const logoffAt = b.logoffAt === undefined ? (cur.logoffAt ? new Date(cur.logoffAt) : null)
      : b.logoffAt === null || b.logoffAt === '' ? null : isoTime(b.logoffAt, 'Out time');
    // Only a shift that is still open may stay open; a closed shift needs an out time.
    if (!logoffAt && cur.logoffAt) throw new HttpError(400, 'Out time is required for a finished shift');
    checkTimes(loginAt, logoffAt);
    await assertNoOverlap(target.id, loginAt, logoffAt, id);
    const minutes = logoffAt ? Math.floor((logoffAt.getTime() - loginAt.getTime()) / 60_000) : null;
    const [row] = await sql`update attendance set mode = ${mode}, login_at = ${loginAt}, logoff_at = ${logoffAt},
        work_date = ${dateIn(target.timezone, loginAt)}, duration_minutes = ${minutes},
        edited_by = ${u.id}, edited_at = now()
      where id = ${id} returning id, work_date, duration_minutes`;
    if (target.id !== u.id) {
      await notify([target.id], { title: 'Your attendance was updated', kind: 'info', link: '/attendance',
        body: `${u.name} changed your shift to ${fmtLocal(loginAt, target.timezone)} → ${fmtLocal(logoffAt, target.timezone)} (${mode}).` }).catch(() => 0);
    }
    await audit(ctx, 'attendance.edit', id, {
      userId: target.id,
      before: { mode: cur.mode, loginAt: cur.loginAt, logoffAt: cur.logoffAt },
      after: { mode, loginAt, logoffAt },
    });
    return { id: row.id, workDate: row.workDate, durationMinutes: row.durationMinutes };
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
