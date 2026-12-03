import { db } from '../lib/db.js';
import { int, str, type Router } from '../lib/http.js';
import { getFeatures, invalidateFeatureCache, requireRole, requireUser } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { ADMIN_FEATURES, EMPLOYEE_FEATURES, type FeatureFlags } from '../../shared/types.js';

export function settingsRoutes(r: Router) {
  r.get('/settings/features', async (ctx) => {
    requireUser(ctx);
    return { features: await getFeatures(true) };
  });

  // Developer-only live feature toggles.
  r.put('/settings/features', async (ctx) => {
    requireRole(ctx, 'developer');
    const cur = await getFeatures(true);
    const next: FeatureFlags = { admin: { ...cur.admin }, employee: { ...cur.employee } };
    for (const k of Object.keys(ADMIN_FEATURES) as (keyof FeatureFlags['admin'])[]) {
      const v = ctx.body?.admin?.[k];
      if (typeof v === 'boolean') next.admin[k] = v;
    }
    for (const k of Object.keys(EMPLOYEE_FEATURES) as (keyof FeatureFlags['employee'])[]) {
      const v = ctx.body?.employee?.[k];
      if (typeof v === 'boolean') next.employee[k] = v;
    }
    const sql = db();
    await sql`insert into settings (key, value, updated_by, updated_at) values ('features', ${sql.json(next as any)}, ${ctx.user!.id}, now())
      on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
    invalidateFeatureCache();
    const changed: string[] = [];
    for (const g of ['admin', 'employee'] as const)
      for (const [k, v] of Object.entries(next[g])) if ((cur[g] as any)[k] !== v) changed.push(`${g}.${k}=${v ? 'on' : 'off'}`);
    await audit(ctx, 'settings.features', 'features', { changed });
    return { features: next };
  });

  // System audit logs (Developer).
  r.get('/audit', async (ctx) => {
    requireRole(ctx, 'developer');
    const sql = db();
    const limit = int(ctx.query.get('limit'), 'limit', 1, 200, 50);
    const offset = int(ctx.query.get('offset'), 'offset', 0, 1_000_000, 0);
    const q = str(ctx.query.get('q'), 'q', { optional: true, max: 100 });
    const like = `%${q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    const rows = await sql`select id, actor_login, action, target, meta, ip, created_at from audit_logs
      where ${q ? sql`(action ilike ${like} or target ilike ${like} or actor_login ilike ${like})` : sql`true`}
      order by id desc limit ${limit} offset ${offset}`;
    const [{ total }] = await sql`select count(*)::int as total from audit_logs
      where ${q ? sql`(action ilike ${like} or target ilike ${like} or actor_login ilike ${like})` : sql`true`}`;
    return { logs: rows, total };
  });
}
