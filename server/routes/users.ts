import { db } from '../lib/db.js';
import { HttpError, oneOf, str, uuid, type Ctx, type Router } from '../lib/http.js';
import { hashPassword, validatePasswordStrength } from '../lib/password.js';
import { requireFeature, requireRole, toPublicUser, USER_COLUMNS, type SessionUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { isValidTimeZone, APP_TZ } from '../lib/time.js';
import { ACTIVE_TASK_STATUSES, type Role } from '../../shared/types.js';

const TEAM_ROLES = ['member', 'team_lead', 'team_manager'] as const;

/** Admins may only manage employees (and only when the Developer has enabled it). Developers manage admins + employees. */
async function canManage(ctx: Ctx, targetRole: Role): Promise<SessionUser> {
  const me = requireRole(ctx, 'developer', 'admin');
  if (targetRole === 'developer') throw new HttpError(403, 'Developer accounts cannot be managed here');
  if (me.role === 'admin') {
    if (targetRole !== 'employee') throw new HttpError(403, 'Admins can only manage employee accounts');
    await requireFeature(ctx, { admin: 'manageEmployees' });
  }
  return me;
}

async function getTarget(id: string) {
  const rows = await db().unsafe(`select ${USER_COLUMNS} from users where id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'User not found');
  return rows[0] as any;
}

export function userRoutes(r: Router) {
  // List accounts. Developers see everyone; admins see employees (+ themselves).
  r.get('/users', async (ctx) => {
    const me = requireRole(ctx, 'developer', 'admin');
    const sql = db();
    const rows = await sql.unsafe(
      `select ${USER_COLUMNS.split(',').map((c) => 'u.' + c.trim()).join(', ')},
        (select count(*) from tasks t where t.assignee_id = u.id and t.status = any($1)) as active_tasks
       from users u ${me.role === 'admin' ? "where u.role = 'employee' or u.id = $2" : ''}
       order by case u.role when 'developer' then 0 when 'admin' then 1 else 2 end, u.name`,
      me.role === 'admin' ? [ACTIVE_TASK_STATUSES, me.id] : [ACTIVE_TASK_STATUSES],
    );
    return { users: rows.map(toPublicUser) };
  });

  r.post('/users', async (ctx) => {
    const role = oneOf(ctx.body.role, 'role', ['admin', 'employee'] as const, 'employee');
    await canManage(ctx, role);
    const loginId = str(ctx.body.loginId, 'Login ID', { min: 3, max: 64 }).toLowerCase();
    if (!/^[a-z0-9@._-]+$/.test(loginId)) throw new HttpError(400, 'Login ID may contain letters, digits, @ . _ - only');
    const name = str(ctx.body.name, 'Name', { min: 2, max: 120 });
    const password = validatePasswordStrength(ctx.body.password);
    const tz = str(ctx.body.timezone, 'Timezone', { optional: true, max: 64 }) || APP_TZ;
    if (!isValidTimeZone(tz)) throw new HttpError(400, 'Invalid timezone');
    const email = str(ctx.body.email, 'Email', { optional: true, max: 200 }) || null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Invalid email');
    const sql = db();
    const [exists] = await sql`select 1 from users where lower(login_id) = ${loginId}`;
    if (exists) throw new HttpError(409, 'That Login ID is already taken');
    const hash = await hashPassword(password);
    const rows = await sql.unsafe(
      `insert into users (login_id, name, email, role, department, designation, team_role, timezone, password_hash, must_change_password, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning ${USER_COLUMNS}`,
      [loginId, name, email, role,
        str(ctx.body.department, 'Department', { optional: true, max: 80 }),
        str(ctx.body.designation, 'Designation', { optional: true, max: 80 }),
        oneOf(ctx.body.teamRole, 'teamRole', TEAM_ROLES, 'member'),
        tz, hash, ctx.body.mustChangePassword !== false, ctx.user!.id],
    );
    await audit(ctx, 'user.create', loginId, { role });
    return { user: toPublicUser(rows[0]) };
  });

  r.patch('/users/:id', async (ctx) => {
    const id = uuid(ctx.params.id, 'id');
    const target = await getTarget(id);
    const me = ctx.user;
    // Anyone with admin/dev may store the Drive folder id of an employee they can see.
    const onlyDrive = Object.keys(ctx.body).every((k) => k === 'driveFolderId');
    if (onlyDrive && me && (me.role === 'developer' || (me.role === 'admin' && target.role === 'employee'))) {
      const folder = ctx.body.driveFolderId === null ? null : str(ctx.body.driveFolderId, 'driveFolderId', { max: 200 });
      await db()`update users set drive_folder_id = ${folder}, updated_at = now() where id = ${id}`;
      return { ok: true };
    }
    await canManage(ctx, target.role);
    if (target.id === me!.id && ctx.body.status === 'suspended') throw new HttpError(400, 'You cannot suspend yourself');

    const fields: Record<string, unknown> = {};
    if (ctx.body.name !== undefined) fields.name = str(ctx.body.name, 'Name', { min: 2, max: 120 });
    if (ctx.body.email !== undefined) fields.email = str(ctx.body.email, 'Email', { optional: true, max: 200 }) || null;
    if (ctx.body.department !== undefined) fields.department = str(ctx.body.department, 'Department', { optional: true, max: 80 });
    if (ctx.body.designation !== undefined) fields.designation = str(ctx.body.designation, 'Designation', { optional: true, max: 80 });
    if (ctx.body.teamRole !== undefined) fields.team_role = oneOf(ctx.body.teamRole, 'teamRole', TEAM_ROLES);
    if (ctx.body.driveFolderId !== undefined) fields.drive_folder_id = ctx.body.driveFolderId || null;
    if (ctx.body.timezone !== undefined) {
      const tz = str(ctx.body.timezone, 'Timezone', { max: 64 });
      if (!isValidTimeZone(tz)) throw new HttpError(400, 'Invalid timezone');
      fields.timezone = tz;
    }
    if (ctx.body.role !== undefined) {
      if (me!.role !== 'developer') throw new HttpError(403, 'Only the Developer can change roles');
      fields.role = oneOf(ctx.body.role, 'role', ['admin', 'employee'] as const);
    }
    let bumpSession = false;
    if (ctx.body.status !== undefined) {
      fields.status = oneOf(ctx.body.status, 'status', ['active', 'suspended'] as const);
      if (fields.status === 'suspended') bumpSession = true; // kill live sessions immediately
    }
    if (!Object.keys(fields).length) throw new HttpError(400, 'Nothing to update');
    const sql = db();
    const rows = await sql.unsafe(
      `update users set ${Object.keys(fields).map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now()
        ${bumpSession ? ', session_version = session_version + 1' : ''}
       where id = $1 returning ${USER_COLUMNS}`,
      [id, ...Object.values(fields)] as any[],
    );
    await audit(ctx, fields.status === 'suspended' ? 'user.suspend' : fields.status === 'active' ? 'user.update_status' : 'user.update', target.loginId, { fields: Object.keys(fields) });
    return { user: toPublicUser(rows[0]) };
  });

  r.post('/users/:id/reset-password', async (ctx) => {
    const id = uuid(ctx.params.id, 'id');
    const target = await getTarget(id);
    await canManage(ctx, target.role);
    const pw = validatePasswordStrength(ctx.body.password);
    const hash = await hashPassword(pw);
    await db()`update users set password_hash = ${hash}, must_change_password = ${ctx.body.mustChangePassword !== false},
      session_version = session_version + 1, updated_at = now() where id = ${id}`;
    await audit(ctx, 'user.reset_password', target.loginId);
    return { ok: true };
  });

  r.delete('/users/:id', async (ctx) => {
    const id = uuid(ctx.params.id, 'id');
    const target = await getTarget(id);
    await canManage(ctx, target.role);
    if (id === ctx.user!.id) throw new HttpError(400, 'You cannot delete your own account');
    await db()`delete from users where id = ${id}`;
    await audit(ctx, 'user.delete', target.loginId, { role: target.role });
    return { ok: true };
  });

  // Lightweight directory of active employees (for assignment pickers & filters).
  r.get('/directory', async (ctx) => {
    const me = requireRole(ctx, 'developer', 'admin', 'employee');
    const sql = db();
    if (me.role === 'employee') return { users: [{ id: me.id, name: me.name, department: me.department, designation: me.designation }] };
    const rows = await sql`select u.id, u.name, u.login_id, u.department, u.designation, u.team_role, u.drive_folder_id,
        (select count(*)::int from tasks t where t.assignee_id = u.id and t.status in ${sql(ACTIVE_TASK_STATUSES)}) as active_tasks
      from users u where u.role = 'employee' and u.status = 'active' order by u.name`;
    return { users: rows };
  });

}
