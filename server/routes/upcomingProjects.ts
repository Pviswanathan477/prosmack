import { db } from '../lib/db.js';
import { HttpError, MAX_UPLOAD, dateStr, oneOf, sendFile, str, uuid, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { addDays, dateIn, dayOfWeek, ddmmyyyy, weekStartOf } from '../lib/time.js';
import { notify } from '../lib/notify.js';
import { driveStatus, projectFolder, uploadBuffer } from '../lib/googleDrive.js';
import { createTasks, type NewTask } from './tasks.js';
import type { TaskFile } from '../../shared/types.js';

/**
 * Upcoming projects (Admin / Developer).
 * A draft holds only a project name and a company, with no employee. Files added to a draft
 * are kept in the database ("staged") and are NOT sent to Google Drive. Confirming the
 * project assigns it to an employee (it becomes a regular task) and only then are the held
 * files moved into the company Drive (<Root>/<Employee>/<DD-MM-YYYY>/<Project>/<file>).
 */
const MAX_FILES_PER_PROJECT = 10;
const MAX_STAGED_BYTES = 150_000_000;
const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
const FILE_COLS = `id, project_id, name, mime_type, size, status, drive_file_id, drive_link, drive_path, created_at, moved_at`;

async function hydrate(rows: any[]) {
  if (!rows.length) return [];
  const sql = db();
  const files = await sql.unsafe(`select ${FILE_COLS} from upcoming_project_files where project_id = any($1::uuid[]) order by created_at`, [rows.map((r) => r.id) as any]);
  const byProject = new Map<string, any[]>();
  for (const f of files as any[]) byProject.set(f.projectId, [...(byProject.get(f.projectId) ?? []), f]);
  return rows.map((r) => ({ ...r, files: byProject.get(r.id) ?? [] }));
}

const SELECT = (where: string) => `select p.id, p.name, p.company, p.notes, p.status, p.task_id, p.created_at, p.updated_at, p.confirmed_at,
    c.name as created_by_name, cb.name as confirmed_by_name, a.name as assignee_name,
    coalesce((select json_agg(json_build_object('taskId', t2.id, 'title', t2.title, 'assigneeName', u2.name) order by t2.created_at)
      from tasks t2 join users u2 on u2.id = t2.assignee_id where t2.id = any(p.task_ids)), '[]'::json) as works
  from upcoming_projects p
  left join users c on c.id = p.created_by
  left join users cb on cb.id = p.confirmed_by
  left join tasks t on t.id = p.task_id
  left join users a on a.id = t.assignee_id
  ${where}`;

async function loadProject(id: string) {
  const [p] = await db().unsafe(SELECT('where p.id = $1'), [id]);
  if (!p) throw new HttpError(404, 'Upcoming project not found');
  return (await hydrate([p]))[0];
}

function parseDraft(b: any) {
  return {
    name: str(b.name, 'Project name', { min: 2, max: 120 }),
    company: str(b.company, 'Company', { min: 1, max: 160 }),
    notes: str(b.notes, 'Notes', { optional: true, max: 4000 }),
  };
}

/**
 * Move a confirmed project's held files into the assignee's Drive project folder and attach
 * them to the task. Files that fail stay held so the move can be retried.
 */
async function moveFilesToDrive(projectId: string, actorName: string): Promise<{ moved: number; staged: number; error?: string }> {
  const sql = db();
  const [p] = await sql`select p.id, p.name, p.status, p.task_id, t.assignee_id, u.name as assignee_name, u.drive_folder_id, u.timezone
    from upcoming_projects p left join tasks t on t.id = p.task_id left join users u on u.id = t.assignee_id where p.id = ${projectId}`;
  if (!p || p.status !== 'confirmed') throw new HttpError(409, 'Files go to Google Drive only after the project is confirmed');
  const staged = await sql`select id, name, mime_type, size from upcoming_project_files where project_id = ${p.id} and status = 'staged' order by created_at`;
  if (!staged.length) return { moved: 0, staged: 0 };
  if (!p.taskId || !p.assigneeId) return { moved: 0, staged: staged.length, error: 'The task for this project was deleted, so its files have nowhere to go.' };
  const st = await driveStatus();
  if (!st.connected) return { moved: 0, staged: staged.length, error: 'Company Google Drive is not connected yet. Files stay held until it is.' };
  let moved = 0;
  try {
    const owner = { id: p.assigneeId, name: p.assigneeName, driveFolderId: p.driveFolderId };
    const folder = await projectFolder(owner, ddmmyyyy(dateIn(p.timezone)), p.name);
    for (const f of staged as any[]) {
      const [row] = await sql`select data from upcoming_project_files where id = ${f.id} and status = 'staged'`;
      if (!row?.data) continue;
      const up = await uploadBuffer({ name: f.name, mimeType: f.mimeType, data: row.data as Buffer, parentId: folder.folderId });
      const path = `${folder.path}/${f.name}`;
      const file: TaskFile = {
        id: up.id, name: up.name || f.name, mimeType: up.mimeType || f.mimeType, size: Number(up.size ?? f.size),
        webViewLink: up.webViewLink, path, uploadedBy: actorName, uploadedAt: new Date().toISOString(),
      };
      await sql.begin(async (tx) => {
        await tx`update upcoming_project_files set status = 'in_drive', data = null, drive_file_id = ${up.id},
          drive_link = ${up.webViewLink ?? null}, drive_path = ${path}, moved_at = now() where id = ${f.id}`;
        await tx`update tasks set files = files || ${tx.json([file] as any)}::jsonb, updated_at = now() where id = ${p.taskId}`;
      });
      moved++;
    }
    return { moved, staged: staged.length };
  } catch (e) {
    return { moved, staged: staged.length, error: (e as Error).message };
  }
}

/** Next Mon–Sat date on or after ymd (Sunday moves to Monday). */
const workday = (ymd: string) => (dayOfWeek(ymd) === 0 ? addDays(ymd, 1) : ymd);
const MAX_SCHEDULE_DAYS = 56; // don't place a milestone more than 8 weeks out

/**
 * Put each confirmed work item on its employee's weekly schedule: a start milestone on the
 * first working day, a progress check halfway when the work spans 4+ days, and a delivery
 * milestone on the due date. Returns how many milestones were added.
 */
async function scheduleConfirmedWork(tasks: any[], project: string, actorId: string): Promise<number> {
  if (!tasks.length) return 0;
  const sql = db();
  const users = await sql`select id, timezone from users where id in ${sql([...new Set(tasks.map((t) => t.assigneeId as string))])}`;
  const tzOf = new Map(users.map((x: any) => [x.id, x.timezone || 'Asia/Kolkata']));
  const perUser = new Map<string, number>();
  let added = 0;
  await sql.begin(async (tx) => {
    for (const t of tasks) {
      const start = workday(dateIn(tzOf.get(t.assigneeId) ?? 'Asia/Kolkata'));
      const due = t.dueDate ? workday(String(t.dueDate).slice(0, 10)) : null;
      const span = due ? Math.round((Date.parse(due) - Date.parse(start)) / 86_400_000) : 0;
      const marks: { date: string; title: string; notes: string }[] = [{ date: start, title: `Start: ${t.title}`, notes: `${project}${due ? ` · due ${due}` : ''}` }];
      if (due && span >= 4 && span <= MAX_SCHEDULE_DAYS) marks.push({ date: workday(addDays(start, Math.floor(span / 2))), title: `Progress check: ${t.title}`, notes: project });
      if (due && span > 0 && span <= MAX_SCHEDULE_DAYS) marks.push({ date: due, title: `Deliver: ${t.title}`, notes: project });
      for (const m of marks) {
        const title = m.title.length > 200 ? m.title.slice(0, 199) + '…' : m.title;
        await tx`insert into schedules (user_id, week_start, day, title, notes, source, created_by)
          values (${t.assigneeId}, ${weekStartOf(m.date)}, ${(dayOfWeek(m.date) + 6) % 7}, ${title}, ${m.notes}, 'upcoming', ${actorId})`;
        added++;
        perUser.set(t.assigneeId, (perUser.get(t.assigneeId) ?? 0) + 1);
      }
    }
  });
  for (const [uid, n] of perUser) {
    await notify([uid], { title: 'Weekly schedule updated', body: `${n} milestone${n > 1 ? 's' : ''} added for ${project}`, kind: 'schedule', link: '/crm/schedule' });
  }
  return added;
}

export function upcomingProjectRoutes(r: Router) {
  r.get('/upcoming-projects', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const status = oneOf(ctx.query.get('status') || 'draft', 'status', ['draft', 'confirmed'] as const);
    const rows = await db().unsafe(SELECT(`where p.status = $1 order by ${status === 'draft' ? 'p.created_at desc' : 'p.confirmed_at desc'} limit 300`), [status]);
    const [{ drafts }] = await db()`select count(*)::int as drafts from upcoming_projects where status = 'draft'`;
    return { projects: await hydrate(rows as any[]), drafts, limits: { maxFileBytes: MAX_UPLOAD, maxFiles: MAX_FILES_PER_PROJECT } };
  });

  r.post('/upcoming-projects', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const d = parseDraft(ctx.body);
    const [row] = await db()`insert into upcoming_projects (name, company, notes, created_by)
      values (${d.name}, ${d.company}, ${d.notes}, ${u.id}) returning id`;
    await audit(ctx, 'upcoming_project.create', `${d.name} · ${d.company}`);
    return { project: await loadProject(row.id) };
  });

  r.patch('/upcoming-projects/:id', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const p = await loadProject(uuid(ctx.params.id, 'id'));
    if (p.status !== 'draft') throw new HttpError(409, 'This project is already confirmed');
    const d = parseDraft({ ...p, ...ctx.body });
    await db()`update upcoming_projects set name = ${d.name}, company = ${d.company}, notes = ${d.notes}, updated_at = now() where id = ${p.id}`;
    return { project: await loadProject(p.id) };
  });

  r.delete('/upcoming-projects/:id', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const p = await loadProject(uuid(ctx.params.id, 'id'));
    if (p.status !== 'draft') throw new HttpError(409, 'A confirmed project is managed from Tasks');
    await db()`delete from upcoming_projects where id = ${p.id}`;
    await audit(ctx, 'upcoming_project.delete', `${p.name} · ${p.company}`);
    return { ok: true };
  });

  // Binary upload: body = file bytes, headers X-File-Name / X-File-Type. Held in the database, not Drive.
  r.post('/upcoming-projects/:id/files', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const p = await loadProject(uuid(ctx.params.id, 'id'));
    if (p.status !== 'draft') throw new HttpError(409, 'This project is confirmed. Add files from its task instead.');
    const data = ctx.raw;
    if (!data?.length) throw new HttpError(400, 'Empty file');
    let name = 'file';
    try { name = decodeURIComponent(String(ctx.req.headers['x-file-name'] || 'file')); } catch { /* keep default */ }
    name = name.replace(/[\u0000-\u001f\\/]/g, '_').trim().slice(0, 180) || 'file';
    const mime = String(ctx.req.headers['x-file-type'] || 'application/octet-stream').slice(0, 120).replace(/[^\w.+\-/]/g, '') || 'application/octet-stream';
    const sql = db();
    if (p.files.length >= MAX_FILES_PER_PROJECT) throw new HttpError(400, `At most ${MAX_FILES_PER_PROJECT} files per upcoming project`);
    const [{ bytes }] = await sql`select coalesce(sum(size), 0)::bigint as bytes from upcoming_project_files where status = 'staged'`;
    if (Number(bytes) + data.length > MAX_STAGED_BYTES) throw new HttpError(400, 'Too many files are waiting in upcoming projects. Confirm or remove some drafts first.');
    const [f] = await sql`insert into upcoming_project_files (project_id, user_id, name, mime_type, size, data)
      values (${p.id}, ${u.id}, ${name}, ${mime}, ${data.length}, ${data}) returning ${sql.unsafe(FILE_COLS)}`;
    return { file: f };
  });

  r.get('/upcoming-projects/files/:id', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const [f] = await db()`select id, name, mime_type, status, data from upcoming_project_files where id = ${uuid(ctx.params.id, 'id')}`;
    if (!f) throw new HttpError(404, 'File not found');
    if (f.status !== 'staged' || !f.data) throw new HttpError(409, 'This file has moved to Google Drive');
    const inline = ctx.query.get('inline') === '1';
    const safeInline = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain|audio\/|video\/)/.test(f.mimeType);
    ctx.res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return sendFile(ctx, f.name, safeInline ? f.mimeType : 'application/octet-stream', f.data as Buffer, { inline: inline && safeInline });
  });

  r.delete('/upcoming-projects/files/:id', async (ctx) => {
    await requireFeature(ctx, { admin: 'tasks' });
    const [f] = await db()`select id, status from upcoming_project_files where id = ${uuid(ctx.params.id, 'id')}`;
    if (!f) throw new HttpError(404, 'File not found');
    if (f.status !== 'staged') throw new HttpError(409, 'This file is already in Google Drive');
    await db()`delete from upcoming_project_files where id = ${f.id}`;
    return { ok: true };
  });

  // Confirm: allocate the work (one or more work items, each to an employee or to all employees),
  // create the tasks, add them to the employees' weekly schedules, then move held files into Google Drive.
  r.post('/upcoming-projects/:id/confirm', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const id = uuid(ctx.params.id, 'id');
    const b = ctx.body ?? {};
    const sql = db();
    // Claim the draft first so two admins can't confirm it twice.
    const [p] = await sql`update upcoming_projects set status = 'confirmed', confirmed_by = ${u.id}, confirmed_at = now(), updated_at = now()
      where id = ${id} and status = 'draft' returning id, name, company, notes`;
    if (!p) {
      await loadProject(id); // 404 if missing
      throw new HttpError(409, 'This project is already confirmed');
    }
    const release = () => sql`update upcoming_projects set status = 'draft', confirmed_by = null, confirmed_at = null where id = ${p.id}`;
    let out: Awaited<ReturnType<typeof createTasks>>;
    try {
      const dueDate = dateStr(b.dueDate, 'Due date', true);
      const company = `Company: ${p.company}`;
      // Older clients send one assignee; newer ones send a list of work items.
      const raw: any[] = Array.isArray(b.works) ? b.works : [{ title: b.title, description: b.description, priority: b.priority, assigneeId: b.assigneeId }];
      if (!raw.length) throw new HttpError(400, 'Add at least one work item');
      if (raw.length > 40) throw new HttpError(400, 'At most 40 work items');
      let everyone: string[] | null = null;
      const items: NewTask[] = [];
      for (const [i, w] of raw.entries()) {
        const row = raw.length > 1 ? ` (work ${i + 1})` : '';
        const title = str(w.title || (raw.length === 1 ? p.name : ''), `Work name${row}`, { min: 2, max: 200 });
        const desc = str(w.description, `Work details${row}`, { optional: true, max: 4000 });
        const base = {
          title, project: p.name as string, dueDate,
          description: desc.includes(company) ? desc : [company, desc || (raw.length === 1 ? p.notes : '')].filter(Boolean).join('\n\n'),
          priority: oneOf(w.priority, 'priority', PRIORITIES, 'medium'),
        };
        if (w.assigneeId === 'all') {
          everyone ??= (await sql`select id from users where role = 'employee' and status = 'active'`).map((e: any) => e.id as string);
          if (!everyone.length) throw new HttpError(400, 'There are no active employees');
          for (const eid of everyone) items.push({ ...base, assigneeId: eid });
        } else items.push({ ...base, assigneeId: uuid(w.assigneeId, `Employee${row}`) });
      }
      if (items.length > 200) throw new HttpError(400, 'Too many tasks at once');
      out = await createTasks(ctx, items, 'upcoming');
      if (!out.tasks.length) throw new HttpError(409, out.skipped[0]?.reason ?? 'No task created');
    } catch (e) {
      await release();
      throw e;
    }
    const taskIds = out.tasks.map((t: any) => t.id as string);
    await sql`update upcoming_projects set task_id = ${taskIds[0]}, task_ids = ${taskIds}::uuid[] where id = ${p.id}`;
    await audit(ctx, 'upcoming_project.confirm', `${p.name} · ${p.company}`, { tasks: taskIds.length, skipped: out.skipped.length });
    const scheduled = await scheduleConfirmedWork(out.tasks as any[], p.name, u.id);
    const drive = await moveFilesToDrive(p.id, u.name);
    return { project: await loadProject(p.id), taskId: taskIds[0], taskIds, skipped: out.skipped, scheduled, drive };
  });

  // Retry moving a confirmed project's held files into the company Drive.
  r.post('/upcoming-projects/:id/move-to-drive', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const p = await loadProject(uuid(ctx.params.id, 'id'));
    return { drive: await moveFilesToDrive(p.id, u.name), project: await loadProject(p.id) };
  });
}
