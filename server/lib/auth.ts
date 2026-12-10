import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { db } from './db.js';
import { HttpError, isHttps, parseCookies, type Ctx } from './http.js';
import type { AdminFeature, EmployeeFeature, FeatureFlags, PublicUser, Role } from '../../shared/types.js';
import { defaultFeatures } from './schema.js';

export const COOKIE_NAME = 'psk_session';
const SESSION_TTL_S = 7 * 24 * 3600;
const REFRESH_AFTER_S = 24 * 3600;

let warned = false;
function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL) {
    throw new HttpError(503, 'SESSION_SECRET is missing or shorter than 32 characters.', 'SESSION_SECRET_MISSING');
  }
  if (!warned) { console.warn('[auth] SESSION_SECRET not set — using an insecure development secret.'); warned = true; }
  return 'insecure-development-secret-change-me-please-0123456789';
}

interface SessionPayload { sub: string; v: number; iat: number; exp: number; }

function sign(data: string): string {
  return createHmac('sha256', secret()).update(data).digest('base64url');
}

export function encodeSession(p: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(p)).toString('base64url');
  return `${body}.${sign(body)}`;
}

export function decodeSession(token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    if (typeof p.sub !== 'string' || typeof p.exp !== 'number' || p.exp * 1000 < Date.now()) return null;
    return p;
  } catch { return null; }
}

export function cookieAttrs(ctx: Ctx, maxAge: number): string {
  return [`Path=/`, `HttpOnly`, `SameSite=Lax`, `Max-Age=${maxAge}`, isHttps(ctx.req) ? 'Secure' : ''].filter(Boolean).join('; ');
}

export function appendCookie(res: ServerResponse, cookie: string) {
  const prev = res.getHeader('Set-Cookie');
  const list = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
  res.setHeader('Set-Cookie', [...list, cookie]);
}

export function setSessionCookie(ctx: Ctx, userId: string, version: number) {
  const now = Math.floor(Date.now() / 1000);
  const token = encodeSession({ sub: userId, v: version, iat: now, exp: now + SESSION_TTL_S });
  appendCookie(ctx.res, `${COOKIE_NAME}=${token}; ${cookieAttrs(ctx, SESSION_TTL_S)}`);
}

export function clearSessionCookie(ctx: Ctx) {
  appendCookie(ctx.res, `${COOKIE_NAME}=; ${cookieAttrs(ctx, 0)}`);
}

export interface SessionUser extends PublicUser { sessionVersion: number; }

export const USER_COLUMNS = `id, login_id, name, email, role, department, designation, team_role, timezone, status,
  drive_folder_id, must_change_password, created_at, last_login_at, session_version`;

export function toPublicUser(u: any): PublicUser {
  return {
    id: u.id, loginId: u.loginId, name: u.name, email: u.email ?? null, role: u.role, department: u.department,
    designation: u.designation, teamRole: u.teamRole, timezone: u.timezone, status: u.status,
    driveFolderId: u.driveFolderId ?? null, mustChangePassword: !!u.mustChangePassword,
    createdAt: u.createdAt instanceof Date ? u.createdAt.toISOString() : u.createdAt,
    lastLoginAt: u.lastLoginAt ? (u.lastLoginAt instanceof Date ? u.lastLoginAt.toISOString() : u.lastLoginAt) : null,
    ...(u.activeTasks !== undefined ? { activeTasks: Number(u.activeTasks) } : {}),
  };
}

/** Resolve the signed cookie into a live, active user (stateless across serverless instances). */
export async function loadSessionUser(ctx: Ctx): Promise<SessionUser | null> {
  const p = decodeSession(parseCookies(ctx.req.headers.cookie)[COOKIE_NAME]);
  if (!p) return null;
  const sql = db();
  const rows = await sql.unsafe(`select ${USER_COLUMNS} from users where id = $1`, [p.sub]);
  const u: any = rows[0];
  if (!u || u.status !== 'active' || u.sessionVersion !== p.v) return null;
  // Sliding renewal so active users stay signed in.
  if (Date.now() / 1000 - p.iat > REFRESH_AFTER_S) setSessionCookie(ctx, u.id, u.sessionVersion);
  return { ...toPublicUser(u), sessionVersion: u.sessionVersion };
}

// ── RBAC ─────────────────────────────────────────────────────
export function requireUser(ctx: Ctx): SessionUser {
  if (!ctx.user) throw new HttpError(401, 'Please sign in', 'UNAUTHENTICATED');
  return ctx.user;
}

export function requireRole(ctx: Ctx, ...roles: Role[]): SessionUser {
  const u = requireUser(ctx);
  if (!roles.includes(u.role)) throw new HttpError(403, 'You do not have permission for this action', 'FORBIDDEN');
  return u;
}

let featureCache: { at: number; value: FeatureFlags } | null = null;
export async function getFeatures(fresh = false): Promise<FeatureFlags> {
  if (!fresh && featureCache && Date.now() - featureCache.at < 5_000) return featureCache.value;
  const rows = await db()`select value from settings where key = 'features'`;
  const def = defaultFeatures();
  const stored = (rows[0]?.value ?? {}) as Partial<FeatureFlags>;
  const value: FeatureFlags = {
    admin: { ...def.admin, ...(stored.admin ?? {}) },
    employee: { ...def.employee, ...(stored.employee ?? {}) },
  };
  featureCache = { at: Date.now(), value };
  return value;
}
export function invalidateFeatureCache() { featureCache = null; }

/**
 * Feature gate. Developers bypass toggles; admins and employees are checked
 * against the live flags set by the Developer console.
 */
export async function requireFeature(
  ctx: Ctx,
  spec: { admin?: AdminFeature; employee?: EmployeeFeature },
): Promise<SessionUser> {
  const u = requireUser(ctx);
  if (u.role === 'developer') return u;
  const f = await getFeatures();
  if (u.role === 'admin') {
    if (!spec.admin) throw new HttpError(403, 'Not available for Admin accounts', 'FORBIDDEN');
    if (!f.admin[spec.admin]) throw new HttpError(403, 'This feature has been disabled by the Developer', 'FEATURE_DISABLED');
  } else {
    if (!spec.employee) throw new HttpError(403, 'Not available for Employee accounts', 'FORBIDDEN');
    if (!f.employee[spec.employee]) throw new HttpError(403, 'This feature has been disabled by the Developer', 'FEATURE_DISABLED');
  }
  return u;
}

export function isManager(u: SessionUser) { return u.role === 'developer' || u.role === 'admin'; }
