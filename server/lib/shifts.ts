import { db } from './db.js';
import { notify } from './notify.js';
import { minutesIn } from './time.js';

/**
 * Admin-controlled shift settings (settings key 'shift').
 * - loginEnabled: Admin master switch for the employee "Shift Login" button.
 * - autoOff:      close open shifts at the daily cut-off and block new logins after it.
 * - cutoff:       local time (HH:MM, each user's timezone) for the auto-off. Default 18:00.
 */
export interface ShiftSettings { loginEnabled: boolean; autoOff: boolean; cutoff: string }
export const DEFAULT_SHIFT_SETTINGS: ShiftSettings = { loginEnabled: true, autoOff: true, cutoff: '18:00' };

let cache: { at: number; value: ShiftSettings } | null = null;

export async function getShiftSettings(fresh = false): Promise<ShiftSettings> {
  if (!fresh && cache && Date.now() - cache.at < 5_000) return cache.value;
  const [row] = await db()`select value from settings where key = 'shift'`;
  const v = (row?.value ?? {}) as Partial<ShiftSettings>;
  const value: ShiftSettings = {
    loginEnabled: typeof v.loginEnabled === 'boolean' ? v.loginEnabled : DEFAULT_SHIFT_SETTINGS.loginEnabled,
    autoOff: typeof v.autoOff === 'boolean' ? v.autoOff : DEFAULT_SHIFT_SETTINGS.autoOff,
    cutoff: isHHMM(v.cutoff) ? v.cutoff : DEFAULT_SHIFT_SETTINGS.cutoff,
  };
  cache = { at: Date.now(), value };
  return value;
}

export async function saveShiftSettings(next: ShiftSettings, userId: string) {
  const sql = db();
  await sql`insert into settings (key, value, updated_by, updated_at) values ('shift', ${sql.json(next as any)}, ${userId}, now())
    on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`;
  cache = null;
}

export function isHHMM(v: unknown): v is string {
  return typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
}

export function cutoffMinutes(cutoff: string) {
  const [h, m] = cutoff.split(':').map(Number);
  return h * 60 + m;
}

/** "18:00" → "6:00 PM" */
export function cutoffLabel(cutoff: string) {
  const [h, m] = cutoff.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Is it past the cut-off right now in this timezone? */
export function pastCutoff(s: ShiftSettings, tz: string, now = new Date()) {
  return s.autoOff && minutesIn(tz, now) >= cutoffMinutes(s.cutoff);
}

/**
 * Close every open shift whose work day has reached the cut-off (in the employee's timezone).
 * The logoff time is the cut-off itself, not "now", so a late cron run never inflates hours.
 * Also closes shifts left open from earlier days. Idempotent.
 */
export async function autoCloseShifts(): Promise<number> {
  const s = await getShiftSettings();
  if (!s.autoOff) return 0;
  const sql = db();
  const rows = await sql`
    with due as (
      select a.id, greatest(a.login_at, (a.work_date + ${s.cutoff}::time) at time zone u.timezone) as off_at
      from attendance a join users u on u.id = a.user_id
      where a.logoff_at is null and now() >= (a.work_date + ${s.cutoff}::time) at time zone u.timezone
    )
    update attendance a set logoff_at = due.off_at, closed_by = 'auto',
      duration_minutes = greatest(0, floor(extract(epoch from (due.off_at - a.login_at)) / 60))::int
    from due where a.id = due.id and a.logoff_at is null
    returning a.id, a.user_id, a.duration_minutes`;
  for (const r of rows as any[]) {
    await notify([r.userId], {
      title: `Shift auto-ended at ${cutoffLabel(s.cutoff)}`,
      body: `Your shift was logged off automatically. Hours counted: ${Math.floor(r.durationMinutes / 60)}h ${r.durationMinutes % 60}m.`,
      kind: 'info', link: '/attendance', dedupeKey: `shift-auto:${r.id}`,
    }).catch(() => 0);
  }
  return rows.length;
}

let lastRun = 0;
/** Cheap lazy trigger for request paths: at most once a minute per server instance. */
export async function maybeAutoCloseShifts() {
  if (Date.now() - lastRun < 60_000) return;
  lastRun = Date.now();
  await autoCloseShifts().catch((e) => console.error('[shift auto-off]', (e as Error).message));
}
