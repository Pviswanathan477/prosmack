import { randomBytes } from 'node:crypto';
import { db } from '../lib/db.js';
import { HttpError, int, isHttps, parseCookies, str, uuid, type Ctx, type Router } from '../lib/http.js';
import { appendCookie, cookieAttrs, requireFeature, requireRole, type SessionUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { dateIn, ddmmyyyy } from '../lib/time.js';
import {
  accountEmail, authUrl, clearAuth, createUploadSession, driveOAuthConfigured, driveStatus, employeeFolder, exchangeCode,
  fileMeta, fileStream, isWithin, listChildren, projectFolder, putChunk, rootFolderId, rootInfo, saveAuth,
} from '../lib/googleDrive.js';

const STATE_COOKIE = 'psk_drive_state';
const MAX_FILE = 5 * 1024 ** 3; // 5 GB
const PREVIEW_MAX = 4_000_000; // Vercel response cap

function appOrigin(ctx: Ctx) {
  const host = String(ctx.req.headers['x-forwarded-host'] || ctx.req.headers.host || '').split(',')[0].trim();
  return `${isHttps(ctx.req) ? 'https' : 'http'}://${host}`;
}
const redirectUri = (ctx: Ctx) => `${appOrigin(ctx)}/api/drive/oauth/callback`;

function redirect(ctx: Ctx, to: string) {
  ctx.res.statusCode = 302;
  ctx.res.setHeader('Location', to);
  ctx.res.end();
  ctx.handled = true;
}

const isMgr = (u: SessionUser) => u.role === 'admin' || u.role === 'developer';

/** The folder an account may browse: managers → company root, employees → their own folder. */
async function homeFolder(u: SessionUser) {
  return isMgr(u) ? rootFolderId() : employeeFolder(u);
}
async function assertCanAccess(u: SessionUser, id: string) {
  if (!(await isWithin(id, await homeFolder(u)))) throw new HttpError(404, 'File not found');
}

export function driveRoutes(r: Router) {
  // Everyone signed in: is the company Drive ready? (No secrets, no tokens.)
  r.get('/drive/status', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const s = await driveStatus();
    if (isMgr(u)) return { status: s };
    return { status: { oauthConfigured: s.oauthConfigured, connected: s.connected && !s.error && s.root.canAdd !== false, root: { name: s.root.name } } };
  });

  // ── One-time connect (Admin / Developer) ──────────────────────────────────
  r.get('/drive/oauth/start', async (ctx) => {
    requireRole(ctx, 'admin', 'developer');
    if (!driveOAuthConfigured()) throw new HttpError(503, 'Set GOOGLE_CLIENT_SECRET (and GOOGLE_CLIENT_ID or VITE_GOOGLE_CLIENT_ID) in Vercel first.');
    const state = randomBytes(24).toString('base64url');
    appendCookie(ctx.res, `${STATE_COOKIE}=${state}; ${cookieAttrs(ctx, 600)}`);
    redirect(ctx, authUrl(redirectUri(ctx), state));
  });

  r.get('/drive/oauth/callback', async (ctx) => {
    const back = (q: string) => redirect(ctx, `/crm/files?${q}`);
    const cookieState = parseCookies(ctx.req.headers.cookie)[STATE_COOKIE];
    appendCookie(ctx.res, `${STATE_COOKIE}=; ${cookieAttrs(ctx, 0)}`);
    const u = ctx.user;
    if (!u || !isMgr(u)) return back('drive_error=' + encodeURIComponent('Sign in to Prosmack as Admin, then connect again.'));
    const state = ctx.query.get('state') || '';
    if (!cookieState || state !== cookieState) return back('drive_error=' + encodeURIComponent('Sign-in expired. Please try again.'));
    if (ctx.query.get('error')) return back('drive_error=' + encodeURIComponent(`Google: ${ctx.query.get('error')}`));
    try {
      const { refreshToken, accessToken } = await exchangeCode(str(ctx.query.get('code'), 'code', { max: 2000 }), redirectUri(ctx));
      const email = await accountEmail(accessToken);
      const root = await rootInfo(accessToken).catch(() => null);
      if (!root) return back('drive_error=' + encodeURIComponent(`${email ?? 'This Google account'} can't open the company folder. Share the folder with it as Editor, or connect the owner account.`));
      if (!root.canAdd) return back('drive_error=' + encodeURIComponent(`${email ?? 'This Google account'} has view-only access to "${root.name}". Give it Editor access, or connect the owner account.`));
      await saveAuth(refreshToken, email, u.id);
      await audit(ctx, 'drive.connect', email ?? 'unknown', { folder: root.name });
      return back('drive=connected');
    } catch (e) {
      return back('drive_error=' + encodeURIComponent((e as Error).message));
    }
  });

  r.post('/drive/disconnect', async (ctx) => {
    requireRole(ctx, 'admin', 'developer');
    await clearAuth();
    await audit(ctx, 'drive.disconnect', 'company');
    return { ok: true };
  });

  // ── Uploads ──────────────────────────────────────────────────────────────
  // Creates <Root>/<Employee>/<DD-MM-YYYY>/<Project> and a resumable upload for one file.
  r.post('/drive/uploads', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const b = ctx.body ?? {};
    const name = str(b.fileName, 'fileName', { min: 1, max: 300 }).replace(/[\r\n]/g, ' ');
    const mimeType = str(b.mimeType, 'mimeType', { optional: true, max: 200 }) || 'application/octet-stream';
    const size = int(b.size, 'size', 0, MAX_FILE);
    const sql = db();

    let owner: { id: string; name: string; driveFolderId: string | null; timezone: string } = u;
    let project = str(b.projectName, 'projectName', { optional: true, max: 120 }) || 'General';
    let taskId: string | null = null;
    if (b.taskId) {
      taskId = uuid(b.taskId, 'taskId');
      const [t] = await sql`select t.id, t.title, t.project, t.assignee_id, a.name, a.drive_folder_id, a.timezone
        from tasks t join users a on a.id = t.assignee_id where t.id = ${taskId}`;
      if (!t || (u.role === 'employee' && t.assigneeId !== u.id)) throw new HttpError(404, 'Task not found');
      owner = { id: t.assigneeId, name: t.name, driveFolderId: t.driveFolderId, timezone: t.timezone };
      project = t.project || t.title;
    }
    const date = ddmmyyyy(dateIn(owner.timezone));
    const folder = await projectFolder(owner, date, project);
    const origin = String(ctx.req.headers.origin || '') === appOrigin(ctx) ? appOrigin(ctx) : undefined;
    const uploadUrl = await createUploadSession({ name, mimeType, size, parentId: folder.folderId, origin });
    const path = `${folder.path}/${name}`;
    await sql`delete from drive_uploads where created_at < now() - interval '2 days'`;
    const [row] = await sql`insert into drive_uploads (user_id, upload_url, size, name, path, task_id)
      values (${u.id}, ${uploadUrl}, ${size}, ${name}, ${path}, ${taskId}) returning id`;
    return { uploadId: row.id, uploadUrl, path };
  });

  // Fallback: the browser sends the file to us in chunks (< 4 MB) and we forward them to Google.
  // Empty body = ask Google how much it has already received.
  r.put('/drive/uploads/:id/chunk', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const [up] = await db()`select id, upload_url, size from drive_uploads where id = ${uuid(ctx.params.id, 'id')} and user_id = ${u.id}`;
    if (!up) throw new HttpError(404, 'Upload not found — start again');
    const start = int(ctx.req.headers['x-range-start'], 'X-Range-Start', 0, Number(up.size));
    const chunk = ctx.raw ?? Buffer.alloc(0);
    if (start + chunk.length > Number(up.size)) throw new HttpError(400, 'Chunk is past the end of the file');
    const r2 = await putChunk(up.uploadUrl, chunk, start, Number(up.size));
    if (r2.done) await db()`update drive_uploads set file_id = ${r2.file.id} where id = ${up.id}`;
    return r2;
  });

  // ── Browse & preview ─────────────────────────────────────────────────────
  r.get('/drive/list', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const home = await homeFolder(u);
    const id = str(ctx.query.get('folderId'), 'folderId', { optional: true, max: 200 }) || home;
    if (id !== home) await assertCanAccess(u, id);
    const homeName = isMgr(u) ? (await rootInfo()).name : u.name;
    return { home: { id: home, name: homeName }, folderId: id, items: await listChildren(id) };
  });

  r.get('/drive/files/:id/content', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'drive', employee: 'drive' });
    const id = str(ctx.params.id, 'id', { max: 200 });
    await assertCanAccess(u, id);
    const meta = await fileMeta(id);
    if (Number(meta.size || 0) > PREVIEW_MAX) throw new HttpError(413, 'This file is too large to preview here. Open it in Google Drive.');
    const stream = await fileStream(id);
    ctx.res.statusCode = 200;
    ctx.res.setHeader('Content-Type', meta.mimeType || 'application/octet-stream');
    ctx.res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(meta.name)}`);
    ctx.res.setHeader('Cache-Control', 'private, no-store');
    ctx.handled = true;
    await new Promise<void>((resolve, reject) => { stream.on('error', reject); ctx.res.on('finish', resolve); stream.pipe(ctx.res); });
  });

  // Admin: make sure an employee's folder exists inside the company root.
  r.post('/drive/employee-folder/:userId', async (ctx) => {
    await requireFeature(ctx, { admin: 'manageEmployees' });
    const [emp] = await db()`select id, name, drive_folder_id from users where id = ${uuid(ctx.params.userId, 'userId')}`;
    if (!emp) throw new HttpError(404, 'User not found');
    return { folderId: await employeeFolder(emp as any) };
  });
}
