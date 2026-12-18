import { db } from '../lib/db.js';
import { HttpError, dateStr, monthStr, oneOf, str, uuid, type Router } from '../lib/http.js';
import { requireRole, requireUser, type SessionUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { currentMonth, dateIn, monthRange } from '../lib/time.js';
import { holidaysBetween, type Holiday } from '../lib/holidays.js';

const KINDS = ['meeting', 'project_alert', 'reminder', 'holiday'] as const;
const KIND_LABEL: Record<(typeof KINDS)[number], string> = { meeting: 'Meeting', project_alert: 'Project alert', reminder: 'Reminder', holiday: 'Company holiday' };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const isManager = (u: SessionUser) => u.role === 'developer' || u.role === 'admin';

/** Birthday of `birth` (YYYY-MM-DD) in `year`. 29 Feb falls on 28 Feb in other years. */
function birthdayIn(birth: string, year: number) {
  let [m, d] = birth.slice(5).split('-').map(Number);
  if (m === 2 && d === 29 && new Date(Date.UTC(year, 1, 29)).getUTCMonth() !== 1) d = 28;
  return `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

async function birthdaysBetween(start: string, end: string) {
  const rows = await db()`select id, name, birth_date from users where status = 'active' and birth_date is not null order by name`;
  const out: { userId: string; name: string; date: string }[] = [];
  for (const y of new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])) {
    for (const r of rows as any[]) {
      const date = birthdayIn(r.birthDate, y);
      if (date >= start && date <= end) out.push({ userId: r.id, name: r.name, date });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

async function marksBetween(u: SessionUser, start: string, end: string) {
  return db()`select m.id, m.mark_date as date, m.title, m.kind, m.mark_time as time, m.notes, m.visibility,
      m.created_by, c.name as created_by_name, (m.created_by = ${u.id}) as mine
    from calendar_marks m join users c on c.id = m.created_by
    where m.mark_date between ${start} and ${end} and (m.visibility = 'everyone' or m.created_by = ${u.id})
    order by m.mark_date, m.mark_time nulls first, m.created_at`;
}

export function calendarRoutes(r: Router) {
  // Everything to show on the attendance calendar for a month, plus "Today's special".
  r.get('/calendar', async (ctx) => {
    const u = requireUser(ctx);
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const { start, end } = monthRange(month);
    const today = dateIn(u.timezone);
    const [{ holidays, listed }, birthdays, marks] = await Promise.all([holidaysBetween(start, end), birthdaysBetween(start, end), marksBetween(u, start, end)]);
    const company: Holiday[] = (marks as any[]).filter((m) => m.kind === 'holiday').map((m) => ({ date: m.date, name: m.title, kind: 'company', source: 'Company' }));
    let todayInfo;
    if (today >= start && today <= end) {
      todayInfo = { date: today, holidays: [...holidays, ...company].filter((h) => h.date === today), birthdays: birthdays.filter((b) => b.date === today),
        marks: (marks as any[]).filter((m) => m.date === today && m.kind !== 'holiday') };
    } else {
      const [t, b, m] = await Promise.all([holidaysBetween(today, today), birthdaysBetween(today, today), marksBetween(u, today, today)]);
      todayInfo = { date: today, holidays: [...t.holidays, ...(m as any[]).filter((x) => x.kind === 'holiday').map((x) => ({ date: x.date, name: x.title, kind: 'company', source: 'Company' }))],
        birthdays: b, marks: (m as any[]).filter((x) => x.kind !== 'holiday') };
    }
    return { month, holidays: [...holidays, ...company].sort((a, b) => a.date.localeCompare(b.date)), birthdays, marks, today: todayInfo, tamilNaduListed: listed };
  });

  // Anyone can mark a date (meeting, project alert, reminder) for themselves or for everyone.
  // Company holidays are for Admins and Developers.
  r.post('/calendar/marks', async (ctx) => {
    const u = requireUser(ctx);
    const date = dateStr(ctx.body.date, 'date')!;
    const kind = oneOf(ctx.body.kind, 'kind', KINDS, 'meeting');
    if (kind === 'holiday' && !isManager(u)) throw new HttpError(403, 'Only Admins and Developers can add company holidays', 'FORBIDDEN');
    const title = str(ctx.body.title, 'Title', { min: 2, max: 160 });
    const time = ctx.body.time ? String(ctx.body.time) : null;
    if (time && !HHMM.test(time)) throw new HttpError(400, 'Time must be HH:MM');
    const notes = str(ctx.body.notes, 'Notes', { optional: true, max: 1000 });
    const visibility = kind === 'holiday' ? 'everyone' : oneOf(ctx.body.visibility, 'visibility', ['everyone', 'me'] as const, 'everyone');
    const [row] = await db()`insert into calendar_marks (mark_date, title, kind, mark_time, notes, visibility, created_by)
      values (${date}, ${title}, ${kind}, ${time}, ${notes}, ${visibility}, ${u.id}) returning id`;
    if (visibility === 'everyone') {
      const others = await db()`select id from users where status = 'active' and id <> ${u.id}`;
      const when = new Date(date + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
      await notify(others.map((o: any) => o.id), { title: `${KIND_LABEL[kind]}: ${title}`, body: `${when}${time ? ` at ${time}` : ''} · marked by ${u.name}`,
        kind: 'info', link: '/crm/attendance', dedupeKey: `mark:${row.id}` }).catch(() => 0);
    }
    await audit(ctx, 'calendar.mark', row.id, { date, kind, visibility });
    return { id: row.id };
  });

  r.delete('/calendar/marks/:id', async (ctx) => {
    const u = requireUser(ctx);
    const id = uuid(ctx.params.id, 'id');
    const [m] = await db()`select id, created_by, visibility from calendar_marks where id = ${id}`;
    if (!m || (m.visibility === 'me' && m.createdBy !== u.id)) throw new HttpError(404, 'Mark not found');
    if (m.createdBy !== u.id && !isManager(u)) throw new HttpError(403, 'You can only remove dates you marked', 'FORBIDDEN');
    await db()`delete from calendar_marks where id = ${id}`;
    await audit(ctx, 'calendar.unmark', id);
    return { ok: true };
  });

  // Everyone except Developers is asked for their own birthday until they give it.
  // Once saved, only a Developer can change it.
  r.get('/calendar/my-birthday', async (ctx) => {
    const u = requireUser(ctx);
    const [row] = await db()`select birth_date from users where id = ${u.id}`;
    return { birthDate: row?.birthDate ?? null, ask: u.role !== 'developer' && !row?.birthDate };
  });

  r.put('/calendar/my-birthday', async (ctx) => {
    const u = requireUser(ctx);
    const birth = dateStr(ctx.body.birthDate, 'birthDate')!;
    if (birth > dateIn(u.timezone)) throw new HttpError(400, 'Birthday cannot be in the future');
    if (birth < '1930-01-01') throw new HttpError(400, 'Please check the year');
    const [row] = await db()`update users set birth_date = ${birth}, updated_at = now() where id = ${u.id} and birth_date is null returning id`;
    if (!row) throw new HttpError(409, 'Your birthday is already saved. Ask the Developer to change it.');
    await audit(ctx, 'user.birthday.self', u.id);
    return { ok: true };
  });

  // Developer: set employees' birthdays.
  r.get('/calendar/birthdays', async (ctx) => {
    requireRole(ctx, 'developer');
    const users = await db()`select id, name, role, department, birth_date from users where status = 'active' order by name`;
    return { users };
  });

  r.put('/calendar/birthdays/:userId', async (ctx) => {
    requireRole(ctx, 'developer');
    const id = uuid(ctx.params.userId, 'userId');
    const birth = dateStr(ctx.body.birthDate, 'birthDate', true);
    if (birth && birth > dateIn('Asia/Kolkata')) throw new HttpError(400, 'Birthday cannot be in the future');
    const [row] = await db()`update users set birth_date = ${birth}, updated_at = now() where id = ${id} returning id`;
    if (!row) throw new HttpError(404, 'User not found');
    await audit(ctx, 'user.birthday', id, { set: !!birth });
    return { ok: true };
  });
}
