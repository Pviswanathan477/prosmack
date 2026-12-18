import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, Router, clientIp, readBody, readRaw, sendJson, type Ctx } from './lib/http.js';
import { loadSessionUser } from './lib/auth.js';
import { ensureSchema } from './lib/schema.js';
import { authRoutes } from './routes/auth.js';
import { userRoutes } from './routes/users.js';
import { settingsRoutes } from './routes/settings.js';
import { taskRoutes } from './routes/tasks.js';
import { scheduleRoutes } from './routes/schedules.js';
import { attendanceRoutes } from './routes/attendance.js';
import { reportRoutes } from './routes/reports.js';
import { notificationRoutes } from './routes/notifications.js';
import { analyticsRoutes } from './routes/analytics.js';
import { aiRoutes } from './routes/ai.js';
import { newsRoutes } from './routes/news.js';
import { cronRoutes } from './routes/cron.js';
import { driveRoutes } from './routes/drive.js';
import { employeeAnalyticsRoutes } from './routes/employeeAnalytics.js';
import { workReportRoutes } from './routes/workReports.js';
import { pushRoutes } from './routes/push.js';
import { upcomingProjectRoutes } from './routes/upcomingProjects.js';
import { calendarRoutes } from './routes/calendar.js';
import { APP_BUILD } from './lib/build.js';

const router = new Router();
router.get('/health', async () => ({ ok: true, time: new Date().toISOString() }));
for (const register of [authRoutes, userRoutes, settingsRoutes, taskRoutes, scheduleRoutes, attendanceRoutes, reportRoutes,
  notificationRoutes, analyticsRoutes, aiRoutes, newsRoutes, cronRoutes, employeeAnalyticsRoutes, workReportRoutes, pushRoutes, upcomingProjectRoutes, driveRoutes, calendarRoutes]) register(router);

/** Resolve the API path from either the Vercel rewrite (?__path=) or the raw URL. */
function resolvePath(url: URL): string {
  const p = url.searchParams.get('__path');
  if (p !== null) return '/' + p.replace(/^\/+/, '');
  return url.pathname.replace(/^\/api/, '') || '/';
}

export async function handle(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const url = new URL(req.url || '/', 'http://localhost');
  const method = (req.method || 'GET').toUpperCase();
  const path = resolvePath(url);
  url.searchParams.delete('__path');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const ctx: Ctx = { req, res, method, path, params: {}, query: url.searchParams, body: {}, ip: clientIp(req), user: null };
  // Lets open tabs / installed apps notice a new deploy and offer a reload.
  if (APP_BUILD) res.setHeader('X-App-Build', APP_BUILD);
  try {
    const m = router.match(method, path);
    if (!m) throw new HttpError(404, 'Not found');
    if (m === 'method') throw new HttpError(405, 'Method not allowed');
    ctx.params = m.params;

    if (method !== 'GET' && method !== 'HEAD') {
      // CSRF defence-in-depth (on top of SameSite=Lax): require a custom header that
      // cross-site forms cannot send without a CORS preflight.
      if (req.headers['x-prosmack'] !== '1') throw new HttpError(403, 'Missing request header');
      if (String(req.headers['content-type'] || '').startsWith('application/octet-stream')) {
        ctx.raw = await readRaw(req);
      } else {
        ctx.body = await readBody(req);
        if (ctx.body === null || typeof ctx.body !== 'object') ctx.body = {};
      }
    }
    if (path !== '/health') {
      await ensureSchema();
      ctx.user = await loadSessionUser(ctx);
    }
    const data = await m.handler(ctx);
    if (!ctx.handled) sendJson(res, 200, data ?? { ok: true });
  } catch (err) {
    const e = err as HttpError & { code?: string };
    if (e instanceof HttpError) {
      if (!res.headersSent) sendJson(res, e.status, { error: e.message, code: e.code });
      else res.end();
      return;
    }
    console.error(`[api] ${method} ${path}`, err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong. Please try again.' });
    else res.end();
  }
}
