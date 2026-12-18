import { db } from '../lib/db.js';
import { HttpError, str, type Router } from '../lib/http.js';
import { DUMMY_HASH, hashPassword, validatePasswordStrength, verifyPassword } from '../lib/password.js';
import { clearSessionCookie, getFeatures, requireUser, setSessionCookie, toPublicUser, USER_COLUMNS } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { checkNoonReminderFor } from './reports.js';
import { aiModelName, aiProvider } from '../lib/ai.js';
import { runFestivalGreetings } from '../lib/festivals.js';

export function authRoutes(r: Router) {
  r.post('/auth/login', async (ctx) => {
    const loginId = str(ctx.body.loginId, 'Login ID', { max: 120 }).toLowerCase();
    const password = str(ctx.body.password, 'Password', { max: 128 });
    const sql = db();

    // Brute-force protection: max 8 failures per login ID / 10 per IP in 15 minutes.
    const [fails] = await sql`select
        count(*) filter (where target = ${loginId})::int as by_login,
        count(*) filter (where ip = ${ctx.ip})::int as by_ip
      from audit_logs where action = 'auth.login_failed' and created_at > now() - interval '15 minutes'`;
    if (fails.byLogin >= 8 || (ctx.ip && fails.byIp >= 10)) {
      throw new HttpError(429, 'Too many failed attempts. Please wait 15 minutes and try again.');
    }

    const rows = await sql.unsafe(`select ${USER_COLUMNS}, password_hash from users where lower(login_id) = $1`, [loginId]);
    const u: any = rows[0];
    const ok = await verifyPassword(password, u?.passwordHash ?? DUMMY_HASH);
    if (!u || !ok) {
      await audit(ctx, 'auth.login_failed', loginId, { loginId });
      throw new HttpError(401, 'Invalid Login ID or password');
    }
    if (u.status !== 'active') {
      await audit(ctx, 'auth.login_blocked', loginId, { loginId, reason: 'suspended' });
      throw new HttpError(403, 'This account is suspended. Contact your administrator.');
    }
    await sql`update users set last_login_at = now() where id = ${u.id}`;
    setSessionCookie(ctx, u.id, u.sessionVersion);
    ctx.user = { ...toPublicUser(u), sessionVersion: u.sessionVersion };
    await audit(ctx, 'auth.login', u.loginId);
    return { user: toPublicUser(u), features: await getFeatures() };
  });

  r.post('/auth/logout', async (ctx) => {
    if (ctx.user) await audit(ctx, 'auth.logout', ctx.user.loginId);
    clearSessionCookie(ctx);
    return { ok: true };
  });

  r.get('/auth/me', async (ctx) => {
    const u = requireUser(ctx);
    const sql = db();
    if (u.role === 'employee') await checkNoonReminderFor(u.id).catch(() => {});
    await runFestivalGreetings({ throttle: true }).catch(() => 0);
    const [{ unread }] = await sql`select count(*)::int as unread from notifications where user_id = ${u.id} and read_at is null`;
    const { sessionVersion, ...pub } = u;
    void sessionVersion;
    return { user: pub, features: await getFeatures(), unread, ai: { provider: aiProvider(), model: aiModelName() } };
  });

  r.post('/auth/change-password', async (ctx) => {
    const u = requireUser(ctx);
    const current = str(ctx.body.currentPassword, 'Current password', { max: 128 });
    const next = validatePasswordStrength(ctx.body.newPassword);
    if (current === next) throw new HttpError(400, 'New password must be different');
    const sql = db();
    const [row] = await sql`select password_hash from users where id = ${u.id}`;
    if (!row || !(await verifyPassword(current, row.passwordHash))) throw new HttpError(400, 'Current password is incorrect');
    const hash = await hashPassword(next);
    const [updated] = await sql`update users set password_hash = ${hash}, must_change_password = false,
      session_version = session_version + 1, updated_at = now() where id = ${u.id} returning session_version`;
    setSessionCookie(ctx, u.id, updated.sessionVersion); // other devices are signed out
    await audit(ctx, 'auth.password_changed', u.loginId);
    return { ok: true };
  });
}
