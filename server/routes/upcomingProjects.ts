import { db } from '../lib/db.js';
import { HttpError, MAX_UPLOAD, dateStr, oneOf, sendFile, str, uuid, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { dateIn, ddmmyyyy } from '../lib/time.js';
import { driveStatus, projectFolder, uploadBuffer } from '../lib/googleDrive.js';
import { createTasks } from './tasks.js';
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
    c.name as created_by_name, cb.name as confirmed_by_name, a.name as assignee_name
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

  // Confirm: assign to an employee (creates the task), then move held files into Google Drive.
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
    let taskId: string;
    try {
      const defaultDescription = [`Company: ${p.company}`, p.notes].filter(Boolean).join('\n\n');
      const item = {
        title: str(b.title || p.name, 'Title', { min: 2, max: 200 }),
        description: str(b.description ?? defaultDescription, 'Description', { optional: true, max: 5000 }),
        project: p.name as string,
        priority: oneOf(b.priority, 'priority', PRIORITIES, 'medium'),
        dueDate: dateStr(b.dueDate, 'Due date', true),
        assigneeId: uuid(b.assigneeId, 'Employee'),
      };
      const out = await createTasks(ctx, [item], 'upcoming');
      if (!out.tasks.length) throw new HttpError(409, out.skipped[0]?.reason ?? 'No task created');
      taskId = out.tasks[0].id as string;
    } catch (e) {
      await release();
      throw e;
    }
    await sql`update upcoming_projects set task_id = ${taskId} where id = ${p.id}`;
    await audit(ctx, 'upcoming_project.confirm', `${p.name} · ${p.company}`);
    const drive = await moveFilesToDrive(p.id, u.name);
    return { project: await loadProject(p.id), taskId, drive };
  });

  // Retry moving a confirmed project's held files into the company Drive.
  r.post('/upcoming-projects/:id/move-to-drive', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'tasks' });
    const p = await loadProject(uuid(ctx.params.id, 'id'));
    return { drive: await moveFilesToDrive(p.id, u.name), project: await loadProject(p.id) };
  });
}
