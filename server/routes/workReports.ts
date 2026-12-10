import { timingSafeEqual } from 'node:crypto';
import { db, type Sql } from '../lib/db.js';
import { HttpError, MAX_UPLOAD, dateStr, isUuid, monthStr, oneOf, sendFile, str, uuid, type Ctx, type Router } from '../lib/http.js';
import { getFeatures, requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { leadershipIds, notify } from '../lib/notify.js';
import { APP_TZ, currentMonth, dateIn, dayOfWeek, minutesIn, monthRange } from '../lib/time.js';
import { ACTIVE_TASK_STATUSES } from '../../shared/types.js';
import { driveStatus, projectFolder, uploadBuffer } from '../lib/googleDrive.js';
import { ddmmyyyy } from '../lib/time.js';

/**
 * 5 PM daily work reports (Monday–Saturday).
 * Employees write what they did (text) per project and attach files. Files are kept in the
 * database ("staged") and are NOT sent to Google Drive until an Admin approves that project item.
 * After approval the server moves them into the company Google Drive
 * (<Root>/<Employee>/<DD-MM-YYYY>/<Project>/<file>) and the stored bytes are deleted.
 */
export const DUE_MINUTES = 17 * 60; // 5:00 PM local
export const REMIND_MINUTES = 16 * 60 + 30; // 4:30 PM local
const MAX_ITEMS = 12;
const MAX_FILES_PER_ITEM = 10;
const MAX_STAGED_BYTES_PER_USER = 60_000_000;

const isWorkday = (ymd: string) => dayOfWeek(ymd) !== 0;

const FILE_COLS = `id, item_id, name, mime_type, size, status, drive_file_id, drive_link, drive_path, created_at, moved_at`;

/** Load reports with their items and file metadata (never the bytes). */
async function hydrate(reportIds: string[], sql: Sql = db()) {
  if (!reportIds.length) return new Map<string, any[]>();
  const items = await sql`select i.*, ru.name as reviewer_name from work_report_items i
    left join users ru on ru.id = i.reviewed_by
    where i.report_id in ${sql(reportIds)} order by i.position, i.created_at`;
  const itemIds = items.map((i: any) => i.id);
  const files = itemIds.length ? await sql.unsafe(`select ${FILE_COLS} from work_report_files where item_id = any($1::uuid[]) order by created_at`, [itemIds as any]) : [];
  const byItem = new Map<string, any[]>();
  for (const f of files as any[]) byItem.set(f.itemId, [...(byItem.get(f.itemId) ?? []), f]);
  const byReport = new Map<string, any[]>();
  for (const it of items as any[]) {
    byReport.set(it.reportId, [...(byReport.get(it.reportId) ?? []), { ...it, files: byItem.get(it.id) ?? [] }]);
  }
  return byReport;
}

async function reportFor(userId: string, date: string) {
  const sql = db();
  const [r] = await sql`select * from work_reports where user_id = ${userId} and report_date = ${date}`;
  if (!r) return null;
  const items = (await hydrate([r.id])).get(r.id) ?? [];
  return { ...r, hours: r.hours == null ? null : Number(r.hours), items };
}

function deadlineInfo(tz: string) {
  const date = dateIn(tz);
  const mins = minutesIn(tz);
  return { date, isWorkday: isWorkday(date), dueAt: '17:00', pastDeadline: mins >= DUE_MINUTES, minutesLeft: Math.max(0, DUE_MINUTES - mins) };
}

/** Owner of a file/item, plus whether the caller may see it. */
async function loadItem(itemId: string) {
  const [it] = await db()`select i.*, r.user_id, r.report_date, u.name as employee_name, u.drive_folder_id
    from work_report_items i join work_reports r on r.id = i.report_id join users u on u.id = r.user_id where i.id = ${itemId}`;
  if (!it) throw new HttpError(404, 'Report item not found');
  return it as any;
}
async function loadFile(fileId: string) {
  const [f] = await db()`select f.id, f.item_id, f.user_id, f.name, f.mime_type, f.size, f.status, f.drive_file_id, f.drive_link, i.status as item_status
    from work_report_files f join work_report_items i on i.id = f.item_id where f.id = ${fileId}`;
  if (!f) throw new HttpError(404, 'File not found');
  return f as any;
}
/**
 * Upload an approved item's held files to <Root>/<Employee>/<DD-MM-YYYY>/<Project>/ in the company
 * Drive, then delete the stored bytes. Files that fail stay held so they can be retried.
 */
async function moveItemFiles(it: any): Promise<{ moved: number; staged: number; error?: string }> {
  const sql = db();
  const staged = await sql`select id, name, mime_type from work_report_files where item_id = ${it.id} and status = 'staged' order by created_at`;
  if (!staged.length) return { moved: 0, staged: 0 };
  const st = await driveStatus();
  if (!st.connected) return { moved: 0, staged: staged.length, error: 'Company Google Drive is not connected yet — files stay held until it is.' };
  let moved = 0;
  try {
    const owner = { id: it.userId, name: it.employeeName, driveFolderId: it.driveFolderId };
    const folder = await projectFolder(owner, ddmmyyyy(String(it.reportDate).slice(0, 10)), it.project);
    for (const f of staged as any[]) {
      const [row] = await sql`select data from work_report_files where id = ${f.id} and status = 'staged'`;
      if (!row?.data) continue;
      const up = await uploadBuffer({ name: f.name, mimeType: f.mimeType, data: row.data as Buffer, parentId: folder.folderId });
      await sql`update work_report_files set status = 'in_drive', data = null, drive_file_id = ${up.id},
        drive_link = ${up.webViewLink ?? null}, drive_path = ${`${folder.path}/${f.name}`}, moved_at = now() where id = ${f.id}`;
      moved++;
    }
    return { moved, staged: staged.length };
  } catch (e) {
    return { moved, staged: staged.length, error: (e as Error).message };
  }
}

async function canReview(ctx: Ctx) {
  const u = ctx.user!;
  if (u.role === 'developer') return true;
  if (u.role !== 'admin') return false;
  return (await getFeatures()).admin.workReports;
}

/** 4:30 PM "due soon" and 5 PM "overdue" reminders, per employee timezone, Mon–Sat. */
export async function checkWorkReportReminderFor(userId: string): Promise<number> {
  const sql = db();
  const [u] = await sql`select id, timezone, role, status from users where id = ${userId}`;
  if (!u || u.role !== 'employee' || u.status !== 'active') return 0;
  if (!(await getFeatures()).employee.workReports) return 0;
  const tz = u.timezone || APP_TZ;
  const date = dateIn(tz);
  if (!isWorkday(date)) return 0;
  const mins = minutesIn(tz);
  if (mins < REMIND_MINUTES) return 0;
  const [has] = await sql`select 1 from work_reports where user_id = ${userId} and report_date = ${date}`;
  if (has) return 0;
  const late = mins >= DUE_MINUTES;
  const key = late ? `eod-late:${date}` : `eod-due:${date}`;
  const [sent] = await sql`select 1 from notifications where dedupe_key = ${`${key}:${userId}`}`;
  if (sent) return 0;
  await notify([userId], late
    ? { title: '⚠️ Daily work report is overdue', body: 'It was due at 5:00 PM. Please submit today’s work report now.', kind: 'reminder', link: '/crm/work-report', dedupeKey: key }
    : { title: '🕔 Daily work report due at 5:00 PM', body: 'Add what you worked on today, per project, with any files.', kind: 'reminder', link: '/crm/work-report', dedupeKey: key });
  return 1;
}

export async function runWorkReportReminders(): Promise<number> {
  const rows = await db()`select id from users where role = 'employee' and status = 'active'`;
  let sent = 0;
  for (const r of rows) sent += (await checkWorkReportReminderFor(r.id as string)) ? 1 : 0;
  return sent;
}

function assertCron(ctx: Ctx) {
  const secret = process.env.CRON_SECRET;
  const given = String(ctx.req.headers.authorization || '');
  const expected = `Bearer ${secret}`;
  if (!secret || given.length !== expected.length || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
    throw new HttpError(401, 'Unauthorized cron call');
  }
}

export function workReportRoutes(r: Router) {
  // Scheduled (Vercel Cron at 4:30 PM and 5:00 PM IST, Mon–Sat) — every employee, timezone-aware.
  r.get('/cron/work-report-reminders', async (ctx) => {
    assertCron(ctx);
    return { sent: await runWorkReportReminders() };
  });

  // Polled by the signed-in employee's app every minute, so reminders follow their own timezone.
  r.post('/work-reports/check-reminder', async (ctx) => {
    const u = ctx.user;
    if (!u) throw new HttpError(401, 'Please sign in', 'UNAUTHENTICATED');
    return { created: u.role === 'employee' ? (await checkWorkReportReminderFor(u.id)) > 0 : false };
  });

  // ── Employee ───────────────────────────────────────────────
  r.get('/work-reports/today', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'workReports' });
    const info = deadlineInfo(u.timezone);
    const sql = db();
    const tasks = await sql`select id, title, project, status from tasks where assignee_id = ${u.id}
      and (status in ${sql(ACTIVE_TASK_STATUSES)} or updated_at > now() - interval '14 days') order by updated_at desc limit 50`;
    const projects = [...new Set(tasks.map((t: any) => (t.project || '').trim()).filter(Boolean))];
    return { ...info, report: await reportFor(u.id, info.date), tasks, projects, limits: { maxFileBytes: MAX_UPLOAD, maxFilesPerItem: MAX_FILES_PER_ITEM, maxItems: MAX_ITEMS } };
  });

  r.put('/work-reports/today', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'workReports' });
    const info = deadlineInfo(u.timezone);
    if (!info.isWorkday) throw new HttpError(400, 'No work report is needed on Sunday.');
    const b = ctx.body;
    const summary = str(b.summary, 'Today’s summary', { min: 5, max: 4000 });
    const blockers = str(b.blockers, 'Blockers', { optional: true, max: 2000 });
    const tomorrow = str(b.tomorrow, 'Plan for tomorrow', { optional: true, max: 2000 });
    const hours = b.hours === '' || b.hours == null ? null : Number(b.hours);
    if (hours != null && (!Number.isFinite(hours) || hours < 0 || hours > 24)) throw new HttpError(400, 'Hours must be between 0 and 24');
    const rawItems: any[] = Array.isArray(b.items) ? b.items : [];
    if (!rawItems.length) throw new HttpError(400, 'Add at least one project you worked on');
    if (rawItems.length > MAX_ITEMS) throw new HttpError(400, `At most ${MAX_ITEMS} projects per report`);
    const items = rawItems.map((it, i) => ({
      id: it.id && isUuid(it.id) ? String(it.id) : null,
      project: str(it.project, `Project (row ${i + 1})`, { min: 1, max: 120 }),
      taskId: it.taskId && isUuid(it.taskId) ? String(it.taskId) : null,
      description: str(it.description, `Work done for ${String(it.project || `row ${i + 1}`)}`, { min: 3, max: 4000 }),
    }));
    const sql = db();
    const taskIds = items.map((i) => i.taskId).filter(Boolean) as string[];
    if (taskIds.length) {
      const own = await sql`select id from tasks where id in ${sql(taskIds)} and assignee_id = ${u.id}`;
      if (own.length !== new Set(taskIds).size) throw new HttpError(400, 'You can only link your own tasks');
    }

    let firstSubmit = false;
    const savedIds: string[] = [];
    await sql.begin(async (tx) => {
      const [rep] = await tx`insert into work_reports (user_id, report_date, summary, hours, blockers, tomorrow, late)
        values (${u.id}, ${info.date}, ${summary}, ${hours}, ${blockers}, ${tomorrow}, ${info.pastDeadline})
        on conflict (user_id, report_date) do update set summary = excluded.summary, hours = excluded.hours,
          blockers = excluded.blockers, tomorrow = excluded.tomorrow, updated_at = now()
        returning id, (xmax = 0) as first_submit`;
      firstSubmit = rep.firstSubmit;
      const existing = await tx`select id, status from work_report_items where report_id = ${rep.id}`;
      const status = new Map(existing.map((e: any) => [e.id, e.status]));
      for (const [pos, it] of items.entries()) {
        if (it.id && status.has(it.id)) {
          if (status.get(it.id) === 'approved') { savedIds.push(it.id); continue; } // approved items are locked
          // Editing a rejected item sends it back for review.
          await tx`update work_report_items set project = ${it.project}, task_id = ${it.taskId}, description = ${it.description},
            position = ${pos}, status = 'pending' where id = ${it.id}`;
          savedIds.push(it.id);
        } else {
          const [row] = await tx`insert into work_report_items (report_id, project, task_id, description, position)
            values (${rep.id}, ${it.project}, ${it.taskId}, ${it.description}, ${pos}) returning id`;
          savedIds.push(row.id);
        }
      }
      // Rows removed by the employee (approved ones can't be removed).
      const keep = new Set(savedIds);
      const drop = existing.filter((e: any) => !keep.has(e.id) && e.status !== 'approved').map((e: any) => e.id);
      if (drop.length) await tx`delete from work_report_items where id in ${tx(drop)}`;
    });

    if (firstSubmit) {
      const leaders = (await leadershipIds()).filter((id) => id !== u.id);
      await notify(leaders, {
        title: `🗂️ ${u.name} submitted the daily work report${info.pastDeadline ? ' (late)' : ''}`,
        body: `${items.length} project${items.length > 1 ? 's' : ''}: ${items.map((i) => i.project).join(', ').slice(0, 140)}`,
        kind: 'report', link: `/crm/work-report?date=${info.date}`, dedupeKey: `eod-submit:${u.id}:${info.date}`,
      });
    }
    return { report: await reportFor(u.id, info.date), itemIds: savedIds };
  });

  r.get('/work-reports/mine', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'workReports' });
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const { start, end } = monthRange(month);
    const sql = db();
    const reps = await sql`select * from work_reports where user_id = ${u.id} and report_date between ${start} and ${end} order by report_date desc`;
    const items = await hydrate(reps.map((x: any) => x.id));
    return { month, reports: reps.map((x: any) => ({ ...x, hours: x.hours == null ? null : Number(x.hours), items: items.get(x.id) ?? [] })) };
  });

  // Binary upload: body = file bytes, headers X-File-Name / X-File-Type.
  r.post('/work-reports/items/:id/files', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'workReports' });
    const it = await loadItem(uuid(ctx.params.id, 'id'));
    if (it.userId !== u.id) throw new HttpError(403, 'You can only add files to your own report');
    if (it.status === 'approved') throw new HttpError(409, 'This project item is already approved');
    const data = ctx.raw;
    if (!data?.length) throw new HttpError(400, 'Empty file');
    let name = 'file';
    try { name = decodeURIComponent(String(ctx.req.headers['x-file-name'] || 'file')); } catch { /* keep default */ }
    name = name.replace(/[\u0000-\u001f\\/]/g, '_').trim().slice(0, 180) || 'file';
    const mime = String(ctx.req.headers['x-file-type'] || 'application/octet-stream').slice(0, 120).replace(/[^\w.+\-/]/g, '') || 'application/octet-stream';
    const sql = db();
    const [{ n }] = await sql`select count(*)::int as n from work_report_files where item_id = ${it.id}`;
    if (n >= MAX_FILES_PER_ITEM) throw new HttpError(400, `At most ${MAX_FILES_PER_ITEM} files per project`);
    const [{ bytes }] = await sql`select coalesce(sum(size), 0)::bigint as bytes from work_report_files where user_id = ${u.id} and status = 'staged'`;
    if (Number(bytes) + data.length > MAX_STAGED_BYTES_PER_USER) {
      throw new HttpError(400, 'You have too many files waiting for approval. Ask your admin to review your earlier reports first.');
    }
    const [f] = await sql`insert into work_report_files (item_id, user_id, name, mime_type, size, data)
      values (${it.id}, ${u.id}, ${name}, ${mime}, ${data.length}, ${data}) returning id, name, mime_type, size, status, created_at`;
    return { file: f };
  });

  r.delete('/work-reports/files/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'workReports', employee: 'workReports' });
    const f = await loadFile(uuid(ctx.params.id, 'id'));
    const reviewer = await canReview(ctx);
    if (f.userId !== u.id && !reviewer) throw new HttpError(403, 'Not allowed');
    if (f.status !== 'staged') throw new HttpError(409, 'This file is already in Google Drive');
    if (f.itemStatus === 'approved' && !reviewer) throw new HttpError(409, 'This project item is already approved');
    await db()`delete from work_report_files where id = ${f.id}`;
    return { ok: true };
  });

  // View / download a staged file (owner or reviewer).
  r.get('/work-reports/files/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'workReports', employee: 'workReports' });
    const f = await loadFile(uuid(ctx.params.id, 'id'));
    if (f.userId !== u.id && !(await canReview(ctx))) throw new HttpError(403, 'Not allowed');
    if (f.status !== 'staged') throw new HttpError(409, 'This file has moved to Google Drive');
    const [row] = await db()`select data from work_report_files where id = ${f.id}`;
    const inline = ctx.query.get('inline') === '1';
    // Staged files are served as downloads unless the type is safe to render inline.
    const safeInline = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain|audio\/|video\/)/.test(f.mimeType);
    ctx.res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return sendFile(ctx, f.name, safeInline ? f.mimeType : 'application/octet-stream', row.data as Buffer, { inline: inline && safeInline });
  });

  // ── Reviewers (Admin / Developer) ─────────────────────────
  r.get('/work-reports', async (ctx) => {
    const me = await requireFeature(ctx, { admin: 'workReports' });
    const date = dateStr(ctx.query.get('date'), 'date', true) ?? dateIn(me.timezone);
    const sql = db();
    const emps = await sql`select id, name, designation, department, drive_folder_id, timezone from users
      where role = 'employee' and status = 'active' order by name`;
    const reps = await sql`select * from work_reports where report_date = ${date}`;
    const items = await hydrate(reps.map((x: any) => x.id));
    const byUser = new Map(reps.map((x: any) => [x.userId, { ...x, hours: x.hours == null ? null : Number(x.hours), items: items.get(x.id) ?? [] }]));
    const rows = emps.map((e: any) => {
      const rep: any = byUser.get(e.id) ?? null;
      const state = !rep ? 'missing' : rep.late ? 'late' : 'submitted';
      return { employee: e, report: rep, state };
    });
    const [{ pending }] = await sql`select count(*)::int as pending from work_report_items where status = 'pending'`;
    const pendingDates = await sql`select r.report_date::text as date, count(*)::int as items from work_report_items i join work_reports r on r.id = i.report_id
      where i.status = 'pending' group by r.report_date order by r.report_date desc limit 14`;
    return { date, isWorkday: isWorkday(date), rows, pending, pendingDates };
  });

  r.post('/work-reports/items/:id/review', async (ctx) => {
    const me = await requireFeature(ctx, { admin: 'workReports' });
    const it = await loadItem(uuid(ctx.params.id, 'id'));
    const action = oneOf(ctx.body.action, 'action', ['approve', 'reject'] as const);
    const feedback = str(ctx.body.feedback, 'Feedback', { optional: action === 'approve', min: action === 'reject' ? 3 : 0, max: 2000 });
    const sql = db();
    await sql`update work_report_items set status = ${action === 'approve' ? 'approved' : 'rejected'}, feedback = ${feedback},
      reviewed_by = ${me.id}, reviewed_at = now() where id = ${it.id}`;
    await audit(ctx, `work_report.${action}`, `${it.employeeName} · ${it.project} · ${it.reportDate}`);
    await notify([it.userId], {
      title: action === 'approve' ? `✅ Work report approved: ${it.project}` : `↩️ Changes requested: ${it.project}`,
      body: action === 'approve' ? `Your ${it.reportDate} work on ${it.project} was approved.` : feedback,
      kind: 'review', link: '/crm/work-report',
    });
    let drive: { moved: number; staged: number; error?: string } | null = null;
    if (action === 'approve') drive = await moveItemFiles({ ...it, status: 'approved' });
    return { item: { id: it.id, status: action === 'approve' ? 'approved' : 'rejected', project: it.project, reportDate: it.reportDate }, drive };
  });

  // Retry moving an approved item's held files into the company Drive.
  r.post('/work-reports/items/:id/move-to-drive', async (ctx) => {
    await requireFeature(ctx, { admin: 'workReports' });
    const it = await loadItem(uuid(ctx.params.id, 'id'));
    if (it.status !== 'approved') throw new HttpError(409, 'Files can only go to Google Drive after the project item is approved');
    return await moveItemFiles(it);
  });
}
