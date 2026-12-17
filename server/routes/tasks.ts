import { randomUUID } from 'node:crypto';
import { isWithin, rootFolderId } from '../lib/googleDrive.js';
import { db, type Sql } from '../lib/db.js';
import { HttpError, dateStr, int, oneOf, str, uuid, type Ctx, type Router } from '../lib/http.js';
import { requireFeature, type SessionUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { activeTaskCount, notify, notifyIfAvailable } from '../lib/notify.js';
import { ACTIVE_TASK_STATUSES, MAX_ACTIVE_PROJECTS, type TaskFile } from '../../shared/types.js';

const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const STATUSES = ['assigned', 'in_progress', 'submitted', 'approved', 'correction', 'trashed'] as const;

export const TASK_SELECT = (sql: Sql) => sql`
  select t.id, t.title, t.description, t.project, t.priority, t.assignee_id, a.name as assignee_name,
         t.created_by, c.name as created_by_name, t.status, t.progress, t.employee_notes, t.feedback,
         t.due_date, t.files, t.source, t.created_at, t.updated_at, t.started_at, t.submitted_at, t.reviewed_at
  from tasks t join users a on a.id = t.assignee_id left join users c on c.id = t.created_by`;

async function loadTask(id: string) {
  const sql = db();
  const [t] = await sql`${TASK_SELECT(sql)} where t.id = ${id}`;
  if (!t) throw new HttpError(404, 'Task not found');
  return t as any;
}

/** Employees only see their own tasks; admins/developers see all. */
function assertCanSee(u: SessionUser, t: any) {
  if (u.role === 'employee' && t.assigneeId !== u.id) throw new HttpError(404, 'Task not found');
}

async function event(sql: Sql, taskId: string, actorId: string, action: string, note = '') {
  await sql`insert into task_events (task_id, actor_id, action, note) values (${taskId}, ${actorId}, ${action}, ${note})`;
}

export interface NewTask { title: string; description: string; project: string; priority: string; dueDate: string | null; assigneeId: string; }

function parseTask(b: any, assigneeRequired = true): Omit<NewTask, 'assigneeId'> & { assigneeId?: string } {
  return {
    title: str(b.title, 'Title', { min: 2, max: 200 }),
    description: str(b.description, 'Description', { optional: true, max: 5000 }),
    project: str(b.project, 'Project', { optional: true, max: 120 }),
    priority: oneOf(b.priority, 'priority', PRIORITIES, 'medium'),
    dueDate: dateStr(b.dueDate, 'Due date', true),
    ...(assigneeRequired || b.assigneeId ? { assigneeId: uuid(b.assigneeId, 'assigneeId') } : {}),
  };
}

/** Insert tasks enforcing the 3-active-projects cap. Returns created + skipped. */
export async function createTasks(ctx: Ctx, items: NewTask[], source: string) {
  const sql = db();
  const batchId = items.length > 1 ? randomUUID() : null;
  const created: any[] = [];
  const skipped: { assigneeId: string; name: string; reason: string; title: string }[] = [];
  await sql.begin(async (tx) => {
    const ids = [...new Set(items.map((i) => i.assigneeId))];
    const emps = await tx`select u.id, u.name, u.role, u.status,
        (select count(*)::int from tasks t where t.assignee_id = u.id and t.status in ${tx(ACTIVE_TASK_STATUSES)}) as active
      from users u where u.id in ${tx(ids)} for update of u`;
    const byId = new Map(emps.map((e: any) => [e.id, e]));
    for (const it of items) {
      const e: any = byId.get(it.assigneeId);
      if (!e || e.role !== 'employee' || e.status !== 'active') {
        skipped.push({ assigneeId: it.assigneeId, name: e?.name ?? 'Unknown', reason: 'Not an active employee', title: it.title });
        continue;
      }
      if (e.active >= MAX_ACTIVE_PROJECTS) {
        skipped.push({ assigneeId: e.id, name: e.name, reason: `Workload limit reached (${MAX_ACTIVE_PROJECTS} active projects)`, title: it.title });
        continue;
      }
      const [t] = await tx`insert into tasks (title, description, project, priority, due_date, assignee_id, created_by, source, batch_id)
        values (${it.title}, ${it.description}, ${it.project}, ${it.priority}, ${it.dueDate}, ${e.id}, ${ctx.user!.id}, ${source}, ${batchId})
        returning id`;
      e.active += 1;
      await event(tx as unknown as Sql, t.id, ctx.user!.id, 'created');
      await notify([e.id], {
        title: 'New task assigned', body: `${it.title}${it.project ? ` · ${it.project}` : ''}`, kind: 'task', link: '/crm/tasks',
      }, tx as unknown as Sql);
      created.push(t.id);
    }
  });
  const tasks = created.length ? await sql`${TASK_SELECT(sql)} where t.id in ${sql(created)} order by t.created_at` : [];
  await audit(ctx, 'task.create', `${created.length} task(s)`, { source, created: created.length, skipped: skipped.length });
  return { tasks, skipped };
}

export function taskRoutes(r: Router) {
  r.get('/tasks', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks', employee: 'tasks' });
    const sql = db();
    const status = ctx.query.get('status');
    const assignee = ctx.query.get('assigneeId');
    const project = ctx.query.get('project');
    const conds = [sql`true`];
    if (u.role === 'employee') conds.push(sql`t.assignee_id = ${u.id}`);
    else if (assignee) conds.push(sql`t.assignee_id = ${uuid(assignee, 'assigneeId')}`);
    if (status === 'active') conds.push(sql`t.status in ${sql(ACTIVE_TASK_STATUSES)}`);
    else if (status) conds.push(sql`t.status = ${oneOf(status, 'status', STATUSES)}`);
    else conds.push(sql`t.status <> 'trashed'`);
    if (project) conds.push(sql`t.project = ${project}`);
    const where = conds.reduce((a, c) => sql`${a} and ${c}`);
    const rows = await sql`${TASK_SELECT(sql)} where ${where} order by
      case t.status when 'correction' then 0 when 'submitted' then 1 when 'in_progress' then 2 when 'assigned' then 3 else 4 end,
      t.updated_at desc limit 500`;
    return { tasks: rows };
  });

  r.get('/tasks/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks', employee: 'tasks' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    assertCanSee(u, t);
    const sql = db();
    const events = await sql`select e.id, e.action, e.note, e.created_at, u.name as actor_name
      from task_events e left join users u on u.id = e.actor_id where e.task_id = ${t.id} order by e.created_at`;
    return { task: t, events };
  });

  // Create a single task, or assign to all active employees at once (assignAll: true).
  r.post('/tasks', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const base = parseTask(ctx.body, !ctx.body.assignAll);
    let items: NewTask[];
    if (ctx.body.assignAll) {
      const emps = await db()`select id from users where role = 'employee' and status = 'active'`;
      if (!emps.length) throw new HttpError(400, 'There are no active employees');
      items = emps.map((e: any) => ({ ...base, assigneeId: e.id }));
    } else items = [base as NewTask];
    const out = await createTasks(ctx, items, ctx.body.assignAll ? 'assign_all' : 'manual');
    if (!out.tasks.length) throw new HttpError(409, out.skipped[0]?.reason ?? 'No task created');
    return out;
  });

  // Bulk create (AI Project Split confirmation).
  r.post('/tasks/bulk', async (ctx) => {
    await requireFeature(ctx, { admin: 'aiProjectSplit' });
    if (!Array.isArray(ctx.body.tasks) || !ctx.body.tasks.length || ctx.body.tasks.length > 60) throw new HttpError(400, 'Provide 1–60 tasks');
    const project = str(ctx.body.project, 'Project', { optional: true, max: 120 });
    const items = ctx.body.tasks.map((t: any) => ({ ...parseTask({ ...t, project: t.project || project }), }) as NewTask);
    return createTasks(ctx, items, 'ai_split');
  });

  // Employee progress update, or admin edit.
  r.patch('/tasks/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks', employee: 'tasks' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    assertCanSee(u, t);
    const sql = db();
    if (u.role === 'employee') {
      if (!['assigned', 'in_progress', 'correction'].includes(t.status)) throw new HttpError(409, 'This task can no longer be edited');
      const progress = ctx.body.progress !== undefined ? int(ctx.body.progress, 'progress', 0, 100) : t.progress;
      const notes = ctx.body.employeeNotes !== undefined ? str(ctx.body.employeeNotes, 'Notes', { optional: true, max: 5000 }) : t.employeeNotes;
      await sql`update tasks set progress = ${progress}, employee_notes = ${notes}, status = 'in_progress',
        started_at = coalesce(started_at, now()), updated_at = now() where id = ${t.id}`;
      if (t.status !== 'in_progress') await event(sql, t.id, u.id, 'started');
      else await event(sql, t.id, u.id, 'progress', `${progress}%`);
    } else {
      const p = parseTask({ ...t, ...ctx.body, assigneeId: ctx.body.assigneeId ?? t.assigneeId });
      if (p.assigneeId !== t.assigneeId) {
        const [e] = await sql`select role, status from users where id = ${p.assigneeId!}`;
        if (!e || e.role !== 'employee' || e.status !== 'active') throw new HttpError(400, 'Assignee must be an active employee');
        if ((await activeTaskCount(p.assigneeId!)) >= MAX_ACTIVE_PROJECTS) throw new HttpError(409, `Assignee already has ${MAX_ACTIVE_PROJECTS} active projects`);
      }
      await sql`update tasks set title = ${p.title}, description = ${p.description}, project = ${p.project}, priority = ${p.priority},
        due_date = ${p.dueDate}, assignee_id = ${p.assigneeId!}, updated_at = now() where id = ${t.id}`;
      await event(sql, t.id, u.id, 'edited');
      if (p.assigneeId !== t.assigneeId) {
        await notify([p.assigneeId!], { title: 'Task reassigned to you', body: p.title, kind: 'task', link: '/crm/tasks' });
        await notifyIfAvailable(t.assigneeId);
      }
      await audit(ctx, 'task.update', t.title);
    }
    return { task: await loadTask(t.id) };
  });

  r.post('/tasks/:id/submit', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'tasks' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    if (t.assigneeId !== u.id) throw new HttpError(404, 'Task not found');
    if (!['assigned', 'in_progress', 'correction'].includes(t.status)) throw new HttpError(409, 'Task cannot be submitted in its current state');
    const sql = db();
    const notes = ctx.body.employeeNotes !== undefined ? str(ctx.body.employeeNotes, 'Notes', { optional: true, max: 5000 }) : t.employeeNotes;
    await sql`update tasks set status = 'submitted', progress = 100, employee_notes = ${notes}, submitted_at = now(),
      started_at = coalesce(started_at, now()), updated_at = now() where id = ${t.id}`;
    await event(sql, t.id, u.id, 'submitted', notes);
    const admins = await sql`select id from users where status = 'active' and role in ('admin','developer')`;
    await notify([...admins.map((a: any) => a.id), t.createdBy].filter(Boolean), {
      title: 'Task submitted for review', body: `${u.name}: ${t.title}`, kind: 'review', link: '/crm/tasks?status=submitted',
    });
    return { task: await loadTask(t.id) };
  });

  // Admin review: approve / request correction / trash.
  r.post('/tasks/:id/review', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    const decision = oneOf(ctx.body.decision, 'decision', ['approve', 'correction', 'trash'] as const);
    const feedback = str(ctx.body.feedback, 'Feedback', { optional: decision !== 'correction', max: 5000 });
    if (decision !== 'trash' && t.status !== 'submitted') throw new HttpError(409, 'Only submitted tasks can be approved or sent back');
    if (t.status === 'trashed') throw new HttpError(409, 'Task is already in trash');
    const status = decision === 'approve' ? 'approved' : decision === 'correction' ? 'correction' : 'trashed';
    const sql = db();
    await sql`update tasks set status = ${status}, feedback = ${feedback || t.feedback}, reviewed_at = now(), reviewed_by = ${u.id},
      updated_at = now() where id = ${t.id}`;
    await event(sql, t.id, u.id, status, feedback);
    const titles = { approved: 'Task approved ✅', correction: 'Correction requested', trashed: 'Task moved to trash' } as const;
    await notify([t.assigneeId], { title: titles[status], body: feedback ? `${t.title} — ${feedback}` : t.title, kind: 'review', link: '/crm/tasks' });
    await audit(ctx, `task.${status}`, t.title, { assignee: t.assigneeName });
    if (status !== 'correction') await notifyIfAvailable(t.assigneeId);
    return { task: await loadTask(t.id) };
  });

  r.delete('/tasks/:id', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    await db()`delete from tasks where id = ${t.id}`;
    await audit(ctx, 'task.delete', t.title, { assignee: t.assigneeName });
    if (ACTIVE_TASK_STATUSES.includes(t.status)) await notifyIfAvailable(t.assigneeId);
    return { ok: true };
  });

  // Attach Drive file metadata (upload happens client-side, straight to Google Drive).
  r.post('/tasks/:id/files', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    assertCanSee(u, t);
    const f = ctx.body.file ?? {};
    const file: TaskFile = {
      id: str(f.id, 'file.id', { max: 200 }),
      name: str(f.name, 'file.name', { max: 300 }),
      mimeType: str(f.mimeType, 'file.mimeType', { optional: true, max: 200 }) || 'application/octet-stream',
      size: f.size ? int(f.size, 'file.size', 0, 1e13) : undefined,
      webViewLink: f.webViewLink && /^https:\/\/(drive|docs)\.google\.com\//.test(f.webViewLink) ? f.webViewLink : undefined,
      path: str(f.path, 'file.path', { optional: true, max: 600 }) || undefined,
      uploadedBy: u.name,
      uploadedAt: new Date().toISOString(),
    };
    // A tab opened before the company-Drive update still uploads to the employee's own Drive.
    if (!ctx.req.headers['x-app-build']) {
      throw new HttpError(409, 'Prosmack has been updated. Refresh the page (or close and reopen the app), then upload the file again.', 'APP_OUTDATED');
    }
    // Only files that live in the company Drive folder can be attached.
    if (!(await isWithin(file.id, rootFolderId()))) throw new HttpError(400, 'That file is not in the company Google Drive folder. Refresh the page and upload it again.');
    const sql = db();
    await sql`update tasks set files = files || ${sql.json([file] as any)}::jsonb, updated_at = now() where id = ${t.id}`;
    await event(sql, t.id, u.id, 'file', file.name);
    return { task: await loadTask(t.id) };
  });

  r.delete('/tasks/:id/files/:fileId', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const t = await loadTask(uuid(ctx.params.id, 'id'));
    assertCanSee(u, t);
    const files = (t.files as TaskFile[]).filter((f) => f.id !== ctx.params.fileId);
    const sql = db();
    await sql`update tasks set files = ${sql.json(files as any)}, updated_at = now() where id = ${t.id}`;
    return { task: await loadTask(t.id) };
  });

}
