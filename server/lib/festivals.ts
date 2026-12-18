import { db } from './db.js';
import { notify } from './notify.js';
import { APP_TZ, dateIn, hourIn } from './time.js';
import { holidaysBetween } from './holidays.js';

/** Festival greetings go out from this hour (office timezone) on the holiday itself. */
const GREET_FROM_HOUR = 7;
let lastRun = 0;

/**
 * On a Tamil Nadu Govt holiday or a company holiday, send every active user one bell + device
 * push greeting. Safe to call often: each user gets each greeting once (dedupe key).
 * `throttle` skips the work if it already ran in this instance in the last 10 minutes.
 */
export async function runFestivalGreetings(opts: { throttle?: boolean } = {}): Promise<number> {
  if (opts.throttle && Date.now() - lastRun < 10 * 60_000) return 0;
  lastRun = Date.now();
  if (hourIn(APP_TZ) < GREET_FROM_HOUR) return 0;
  const today = dateIn(APP_TZ);
  const sql = db();
  const { holidays } = await holidaysBetween(today, today);
  const company = await sql`select id, title from calendar_marks where kind = 'holiday' and mark_date = ${today}`;
  const greetings = [
    ...holidays.filter((h) => h.kind === 'govt').map((h) => ({ key: `festival:${today}:${h.name.slice(0, 40)}`, name: h.name, body: "It's a Tamil Nadu Government holiday today, so the office is closed. Warm wishes from Prosmack!" })),
    ...company.map((c: any) => ({ key: `festival:${today}:${c.id}`, name: c.title as string, body: "It's a company holiday today. Enjoy the day off, from all of us at Prosmack!" })),
  ];
  if (!greetings.length) return 0;
  const users = (await sql`select id from users where status = 'active'`).map((u: any) => u.id as string);
  let sent = 0;
  for (const g of greetings) {
    sent += await notify(users, { title: `🎉 ${g.name}`, body: g.body, kind: 'info', link: '/crm/attendance', dedupeKey: g.key }).catch(() => 0);
  }
  return sent;
}
