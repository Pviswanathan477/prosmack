import { db } from './db.js';
import type { Ctx } from './http.js';

export async function audit(ctx: Ctx | null, action: string, target?: string | null, meta: Record<string, unknown> = {}) {
  try {
    const sql = db();
    await sql`insert into audit_logs (actor_id, actor_login, action, target, meta, ip)
      values (${ctx?.user?.id ?? null}, ${ctx?.user?.loginId ?? (meta.loginId as string) ?? null}, ${action}, ${target ?? null},
              ${sql.json(meta as any)}, ${ctx?.ip ?? null})`;
  } catch (e) {
    console.error('[audit] failed', e);
  }
}
