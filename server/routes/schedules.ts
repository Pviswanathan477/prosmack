import { db } from '../lib/db.js';
import { HttpError, dateStr, int, str, uuid, type Router } from '../lib/http.js';
import { requireFeature, type SessionUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { dateIn, weekStartOf } from '../lib/time.js';
import { notify } from '../lib/notify.js';

function targetUser(u: SessionUser, requested: unknown): string {
  if (u.role === 'employee') return u.id;
  if (!requested) throw new HttpError(400, 'userId is required');
  return uuid(requested, 'userId');
}

export function scheduleRoutes(r: Router) {
  r.get('/schedules', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'schedule' });
    const sql = db();
    const week = weekStartOf(dateStr(ctx.query.get('weekStart'), 'weekStart', true) ?? dateIn(u.timezone));
    const userId = ctx.query.get('userId');
    const rows = await sql`select s.id, s.user_id, u.name as user_name, s.week_start, s.day, s.title, s.notes, s.progress, s.source
      from schedules s join users u on u.id = s.user_id
      where s.week_start = ${week}
        ${u.role === 'employee' ? sql`and s.user_id = ${u.id}` : userId ? sql`and s.user_id = ${uuid(userId, 'userId')}` : sql``}
      order by u.name, s.day, s.created_at`;
    return { weekStart: week, items: rows };
  });

  r.post('/schedules', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'schedule' });
    const userId = targetUser(u, ctx.body.userId);
    const week = weekStartOf(dateStr(ctx.body.weekStart, 'weekStart')!);
    const sql = db();
    const [row] = await sql`insert into schedules (user_id, week_start, day, title, notes, progress, source, created_by)
      values (${userId}, ${week}, ${int(ctx.body.day, 'day', 0, 5)}, ${str(ctx.body.title, 'Milestone', { min: 2, max: 200 })},
              ${str(ctx.body.notes, 'Notes', { optional: true, max: 2000 })}, ${int(ctx.body.progress, 'progress', 0, 100, 0)}, 'manual', ${u.id})
      returning id`;
    if (userId !== u.id) await notify([userId], { title: 'Weekly schedule updated', body: str(ctx.body.title, 'Milestone'), kind: 'schedule', link: '/crm/schedule' });
    return { id: row.id };
  });

  // Replace/append a full week of milestones (AI Auto-Schedule apply).
  r.post('/schedules/bulk', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'schedule' });
    const userId = targetUser(u, ctx.body.userId);
    const week = weekStartOf(dateStr(ctx.body.weekStart, 'weekStart')!);
    if (!Array.isArray(ctx.body.items) || ctx.body.items.length > 60) throw new HttpError(400, 'items must be a list (max 60)');
    const items = ctx.body.items.map((i: any) => ({
      day: int(i.day, 'day', 0, 5), title: str(i.title, 'Milestone', { min: 2, max: 200 }), notes: str(i.notes, 'Notes', { optional: true, max: 2000 }),
    }));
    const sql = db();
    await sql.begin(async (tx) => {
      if (ctx.body.replace) await tx`delete from schedules where user_id = ${userId} and week_start = ${week}`;
      for (const i of items) {
        await tx`insert into schedules (user_id, week_start, day, title, notes, source, created_by)
          values (${userId}, ${week}, ${i.day}, ${i.title}, ${i.notes}, 'ai', ${u.id})`;
      }
    });
    await audit(ctx, 'schedule.bulk', userId, { week, count: items.length });
    if (userId !== u.id) await notify([userId], { title: 'Your weekly schedule is ready', body: `${items.length} milestones for week of ${week}`, kind: 'schedule', link: '/crm/schedule' });
    return { ok: true, count: items.length };
  });

  r.patch('/schedules/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'schedule' });
    const id = uuid(ctx.params.id, 'id');
    const sql = db();
    const [s] = await sql`select * from schedules where id = ${id}`;
    if (!s || (u.role === 'employee' && s.userId !== u.id)) throw new HttpError(404, 'Milestone not found');
    const title = ctx.body.title !== undefined ? str(ctx.body.title, 'Milestone', { min: 2, max: 200 }) : s.title;
    const notes = ctx.body.notes !== undefined ? str(ctx.body.notes, 'Notes', { optional: true, max: 2000 }) : s.notes;
    const progress = ctx.body.progress !== undefined ? int(ctx.body.progress, 'progress', 0, 100) : s.progress;
    const day = ctx.body.day !== undefined ? int(ctx.body.day, 'day', 0, 5) : s.day;
    await sql`update schedules set title = ${title}, notes = ${notes}, progress = ${progress}, day = ${day}, updated_at = now() where id = ${id}`;
    return { ok: true };
  });

  r.delete('/schedules/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'schedule' });
    const id = uuid(ctx.params.id, 'id');
    const sql = db();
    const [s] = await sql`select user_id from schedules where id = ${id}`;
    if (!s || (u.role === 'employee' && s.userId !== u.id)) throw new HttpError(404, 'Milestone not found');
    await sql`delete from schedules where id = ${id}`;
    return { ok: true };
  });
}
