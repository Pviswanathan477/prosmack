import { db } from '../lib/db.js';
import { HttpError, monthStr, oneOf, sendFile, uuid, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { APP_TZ, currentMonth, dateIn, monthRange } from '../lib/time.js';
import { toCsv } from '../lib/csv.js';
import { ACTIVE_TASK_STATUSES } from '../../shared/types.js';

/**
 * Individual employee performance: work volume, completion time (overall, per project, per priority,
 * per month), punctuality vs due dates, quality (corrections / first-time-right), attendance and
 * 12 PM report discipline — each compared with the team average for the same period.
 */
export const PERIODS = ['month', '3m', '6m', '12m', 'all'] as const;
export type Period = (typeof PERIODS)[number];

const HOUR = 3600_000;
const r1 = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const pct = (num: number, den: number) => (den ? Math.round((num / den) * 100) : null);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function addMonths(month: string, d: number) {
  const [y, m] = month.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + d, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
}
function workdaysBetween(start: string, end: string): number {
  let n = 0;
  for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) n++;
  return n;
}

/** Resolve a period into a date window (inclusive) and the months shown in the trend chart. */
export function periodWindow(period: Period, month: string, firstDate: string | null) {
  const today = dateIn(APP_TZ);
  let startMonth = month;
  const endMonth = month;
  if (period === '3m') startMonth = addMonths(month, -2);
  if (period === '6m') startMonth = addMonths(month, -5);
  if (period === '12m') startMonth = addMonths(month, -11);
  let start = monthRange(startMonth).start;
  let end = monthRange(endMonth).end;
  if (period === 'all') { start = firstDate ?? monthRange(month).start; end = today; }
  if (end > today) end = today;
  // Trend covers the period, and at least the last 6 months so a single month still has context.
  const sixBack = addMonths(endMonth, -5);
  const trendStart = period === 'all' ? start.slice(0, 7) : (startMonth < sixBack ? startMonth : sixBack);
  return { start, end, trendStart, trendEnd: end.slice(0, 7) };
}

interface TaskRow {
  id: string; title: string; project: string; priority: string; status: string; progress: number;
  dueDate: string | null; createdAt: Date; startedAt: Date | null; submittedAt: Date | null; reviewedAt: Date | null;
  corrections: number; submittedLocal: string | null;
}

function taskMetrics(t: TaskRow, today: string) {
  const done = t.status === 'approved' && t.reviewedAt;
  const completionHours = done ? (t.reviewedAt!.getTime() - t.createdAt.getTime()) / HOUR : null;
  const startHours = t.startedAt ? (t.startedAt.getTime() - t.createdAt.getTime()) / HOUR : null;
  const workHours = t.startedAt && t.submittedAt ? (t.submittedAt.getTime() - t.startedAt.getTime()) / HOUR : null;
  const reviewHours = t.submittedAt && t.reviewedAt ? (t.reviewedAt.getTime() - t.submittedAt.getTime()) / HOUR : null;
  // On time = submitted on/before the due date (in the org timezone).
  const onTime = t.dueDate && t.submittedLocal ? t.submittedLocal <= t.dueDate : null;
  const overdue = !!t.dueDate && (ACTIVE_TASK_STATUSES as readonly string[]).includes(t.status) && t.dueDate < today;
  return { completionHours, startHours, workHours, reviewHours, onTime, overdue };
}

function summarize(rows: TaskRow[], today: string) {
  const m = rows.map((t) => ({ t, ...taskMetrics(t, today) }));
  const approved = m.filter((x) => x.completionHours != null);
  const completion = approved.map((x) => x.completionHours!);
  const withDue = approved.filter((x) => x.onTime != null);
  return {
    tasks: rows.length,
    approved: approved.length,
    active: rows.filter((t) => (ACTIVE_TASK_STATUSES as readonly string[]).includes(t.status)).length,
    trashed: rows.filter((t) => t.status === 'trashed').length,
    overdue: m.filter((x) => x.overdue).length,
    corrections: rows.reduce((a, t) => a + t.corrections, 0),
    completionRate: pct(approved.length, rows.filter((t) => t.status !== 'trashed').length),
    avgCompletionHours: r1(avg(completion)),
    medianCompletionHours: r1(median(completion)),
    fastestHours: r1(completion.length ? Math.min(...completion) : null),
    slowestHours: r1(completion.length ? Math.max(...completion) : null),
    avgStartHours: r1(avg(m.filter((x) => x.startHours != null).map((x) => x.startHours!))),
    avgWorkHours: r1(avg(m.filter((x) => x.workHours != null).map((x) => x.workHours!))),
    avgReviewHours: r1(avg(m.filter((x) => x.reviewHours != null).map((x) => x.reviewHours!))),
    onTimeRate: pct(withDue.filter((x) => x.onTime).length, withDue.length),
    onTimeBase: withDue.length,
    firstTimeRightRate: pct(approved.filter((x) => x.t.corrections === 0).length, approved.length),
  };
}

async function loadTasks(userIds: string[] | null, start: string, end: string): Promise<TaskRow[]> {
  const sql = db();
  const startTs = `${start}T00:00:00Z`;
  const endTs = `${end}T23:59:59.999Z`;
  // A task belongs to the period if it was assigned in it, or finished in it.
  return (await sql`
    select t.id, t.title, t.project, t.priority, t.status, t.progress, t.due_date, t.created_at, t.started_at, t.submitted_at, t.reviewed_at,
      t.assignee_id,
      (t.submitted_at at time zone ${APP_TZ})::date::text as submitted_local,
      (select count(*)::int from task_events e where e.task_id = t.id and e.action = 'correction') as corrections
    from tasks t
    where ${userIds ? sql`t.assignee_id in ${sql(userIds)}` : sql`true`}
      and ((t.created_at between ${startTs} and ${endTs}) or (t.reviewed_at between ${startTs} and ${endTs}))
    order by t.created_at desc`) as unknown as TaskRow[];
}

export async function computeEmployeeAnalytics(userId: string, period: Period, month: string) {
  const sql = db();
  const [emp] = await sql`select id, name, login_id, department, designation, team_role, status, timezone, created_at
    from users where id = ${userId} and role = 'employee'`;
  if (!emp) throw new HttpError(404, 'Employee not found');
  // "All time" starts at the earliest of: account creation, first task, first shift.
  const [first] = await sql`select least(
      ${emp.createdAt}::timestamptz,
      (select min(created_at) from tasks where assignee_id = ${userId}),
      (select min(login_at) from attendance where user_id = ${userId})) as at`;
  const firstDate = dateIn(APP_TZ, new Date(first.at ?? emp.createdAt));
  const { start, end, trendStart, trendEnd } = periodWindow(period, month, firstDate);
  const today = dateIn(APP_TZ);

  const [mine, team] = await Promise.all([loadTasks([userId], start, end), loadTasks(null, start, end)]);
  const summary = summarize(mine, today);
  const teamSummary = summarize(team, today);
  const [{ n: employees }] = await sql`select count(*)::int as n from users where role = 'employee' and status = 'active'`;
  const teamPerEmployee = {
    tasks: employees ? r1(team.length / employees) : null,
    approved: employees ? r1(teamSummary.approved / employees) : null,
  };

  // Per project
  const byProject = new Map<string, TaskRow[]>();
  for (const t of mine) {
    const k = t.project?.trim() || '';
    byProject.set(k, [...(byProject.get(k) ?? []), t]);
  }
  const projects = [...byProject.entries()].map(([project, rows]) => {
    const s = summarize(rows, today);
    const times = rows.map((t) => t.createdAt.getTime());
    const finished = rows.filter((t) => t.reviewedAt && t.status === 'approved').map((t) => t.reviewedAt!.getTime());
    return {
      project: project || 'No project', tasks: s.tasks, approved: s.approved, active: s.active, overdue: s.overdue,
      completionRate: s.completionRate, avgCompletionHours: s.avgCompletionHours, avgWorkHours: s.avgWorkHours,
      onTimeRate: s.onTimeRate, corrections: s.corrections, firstTimeRightRate: s.firstTimeRightRate,
      firstAssigned: new Date(Math.min(...times)).toISOString(),
      lastCompleted: finished.length ? new Date(Math.max(...finished)).toISOString() : null,
    };
  }).sort((a, b) => b.tasks - a.tasks);

  // Per priority
  const priorities = (['urgent', 'high', 'medium', 'low'] as const).map((p) => {
    const s = summarize(mine.filter((t) => t.priority === p), today);
    return { priority: p, tasks: s.tasks, approved: s.approved, avgCompletionHours: s.avgCompletionHours, onTimeRate: s.onTimeRate };
  }).filter((p) => p.tasks > 0);

  // Monthly trend (employee vs team average completion time)
  const trend = await sql`
    with months as (
      select to_char(m, 'YYYY-MM') as month from generate_series(${trendStart + '-01'}::date, ${trendEnd + '-01'}::date, interval '1 month') m
    )
    select mo.month,
      (select count(*)::int from tasks t where t.assignee_id = ${userId} and to_char(t.created_at at time zone ${APP_TZ}, 'YYYY-MM') = mo.month) as assigned,
      (select count(*)::int from tasks t where t.assignee_id = ${userId} and t.status = 'approved' and to_char(t.reviewed_at at time zone ${APP_TZ}, 'YYYY-MM') = mo.month) as approved,
      (select round((avg(extract(epoch from (t.reviewed_at - t.created_at))) / 3600)::numeric, 1)::float from tasks t
        where t.assignee_id = ${userId} and t.status = 'approved' and to_char(t.reviewed_at at time zone ${APP_TZ}, 'YYYY-MM') = mo.month) as avg_completion_hours,
      (select round((avg(extract(epoch from (t.reviewed_at - t.created_at))) / 3600)::numeric, 1)::float from tasks t
        where t.status = 'approved' and to_char(t.reviewed_at at time zone ${APP_TZ}, 'YYYY-MM') = mo.month) as team_avg_completion_hours,
      (select round(coalesce(sum(a.duration_minutes), 0) / 60.0, 1)::float from attendance a where a.user_id = ${userId} and to_char(a.work_date, 'YYYY-MM') = mo.month) as hours,
      (select count(*)::int from reports r where r.user_id = ${userId} and to_char(r.report_date, 'YYYY-MM') = mo.month) as reports
    from months mo order by mo.month`;

  // Attendance
  const [att] = await sql`
    select count(distinct work_date)::int as days, coalesce(sum(duration_minutes), 0)::int as minutes,
      count(*) filter (where mode = 'office')::int as office, count(*) filter (where mode = 'remote')::int as remote,
      count(*) filter (where mode = 'field')::int as field,
      to_char(make_interval(secs => avg(extract(epoch from (login_at at time zone ${emp.timezone || APP_TZ})::time))), 'HH24:MI') as avg_login,
      to_char(make_interval(secs => avg(extract(epoch from (logoff_at at time zone ${emp.timezone || APP_TZ})::time)) filter (where logoff_at is not null)), 'HH24:MI') as avg_logoff
    from attendance where user_id = ${userId} and work_date between ${start} and ${end}`;
  const [teamAtt] = await sql`
    select coalesce(sum(duration_minutes), 0)::int as minutes, count(distinct (user_id, work_date))::int as person_days
    from attendance a join users u on u.id = a.user_id and u.role = 'employee' where work_date between ${start} and ${end}`;
  const workdays = workdaysBetween(start, end);

  // 12 PM reports
  const [rep] = await sql`
    select count(*)::int as submitted, round(avg(progress))::int as avg_progress,
      count(*) filter (where extract(hour from (created_at at time zone ${emp.timezone || APP_TZ})) < 12
        or (extract(hour from (created_at at time zone ${emp.timezone || APP_TZ})) = 12 and extract(minute from (created_at at time zone ${emp.timezone || APP_TZ})) = 0))::int as by_noon
    from reports where user_id = ${userId} and report_date between ${start} and ${end}`;
  const [teamRep] = await sql`select count(*)::int as submitted from reports r join users u on u.id = r.user_id and u.role = 'employee'
    where report_date between ${start} and ${end}`;

  const recent = mine.slice(0, 40).map((t) => {
    const x = taskMetrics(t, today);
    return {
      id: t.id, title: t.title, project: t.project || 'No project', priority: t.priority, status: t.status, progress: t.progress,
      dueDate: t.dueDate, createdAt: t.createdAt, submittedAt: t.submittedAt, reviewedAt: t.reviewedAt, corrections: t.corrections,
      completionHours: r1(x.completionHours), onTime: x.onTime, overdue: x.overdue,
    };
  });

  return {
    employee: { id: emp.id, name: emp.name, loginId: emp.loginId, department: emp.department, designation: emp.designation, teamRole: emp.teamRole, status: emp.status },
    period, month, range: { start, end }, workdays,
    summary, team: { ...teamSummary, perEmployee: teamPerEmployee, employees },
    projects, priorities, trend, recent,
    attendance: {
      daysPresent: att.days, hours: r1(att.minutes / 60), avgHoursPerDay: att.days ? r1(att.minutes / 60 / att.days) : null,
      attendanceRate: pct(att.days, workdays), modes: { office: att.office, remote: att.remote, field: att.field },
      avgLogin: att.avgLogin, avgLogoff: att.avgLogoff,
      teamAvgHoursPerDay: teamAtt.personDays ? r1(teamAtt.minutes / 60 / teamAtt.personDays) : null,
    },
    reports: {
      submitted: rep.submitted, expected: workdays, compliance: pct(rep.submitted, workdays), avgProgress: rep.avgProgress,
      byNoonRate: pct(rep.byNoon, rep.submitted),
      teamCompliance: employees ? pct(teamRep.submitted, workdays * employees) : null,
    },
  };
}

export function employeeAnalyticsRoutes(r: Router) {
  r.get('/analytics/employees/:id', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'analytics' });
    const period = oneOf(ctx.query.get('period'), 'period', PERIODS, 'month');
    return computeEmployeeAnalytics(uuid(ctx.params.id, 'id'), period, monthStr(ctx.query.get('month'), currentMonth(u.timezone)));
  });

  r.get('/analytics/employees/:id/export', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'exports' });
    const period = oneOf(ctx.query.get('period'), 'period', PERIODS, 'month');
    const format = oneOf(ctx.query.get('format'), 'format', ['csv', 'json'] as const, 'csv');
    const data = await computeEmployeeAnalytics(uuid(ctx.params.id, 'id'), period, monthStr(ctx.query.get('month'), currentMonth(u.timezone)));
    await audit(ctx, `export.employee_${format}`, data.employee.name, { period, range: data.range });
    const slug = data.employee.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'employee';
    const name = `prosmack-${slug}-${data.range.start}_to_${data.range.end}`;
    if (format === 'json') return sendFile(ctx, `${name}.json`, 'application/json', JSON.stringify(data, null, 2));
    const s = data.summary;
    const lines: unknown[][] = [
      ['Employee', data.employee.name], ['Period', `${data.range.start} to ${data.range.end}`], [],
      ['Metric', 'Employee', 'Team'],
      ['Tasks', s.tasks, data.team.perEmployee.tasks], ['Approved', s.approved, data.team.perEmployee.approved],
      ['Completion rate %', s.completionRate, data.team.completionRate],
      ['Avg completion (h)', s.avgCompletionHours, data.team.avgCompletionHours], ['Median completion (h)', s.medianCompletionHours, data.team.medianCompletionHours],
      ['Avg time to start (h)', s.avgStartHours, data.team.avgStartHours], ['Avg work time (h)', s.avgWorkHours, data.team.avgWorkHours],
      ['Avg review wait (h)', s.avgReviewHours, data.team.avgReviewHours], ['On-time %', s.onTimeRate, data.team.onTimeRate],
      ['First-time-right %', s.firstTimeRightRate, data.team.firstTimeRightRate], ['Corrections', s.corrections, ''], ['Overdue now', s.overdue, ''],
      ['Attendance days', data.attendance.daysPresent, ''], ['Hours logged', data.attendance.hours, ''],
      ['Avg hours/day', data.attendance.avgHoursPerDay, data.attendance.teamAvgHoursPerDay],
      ['Report compliance %', data.reports.compliance, data.reports.teamCompliance], ['Reports by noon %', data.reports.byNoonRate, ''], [],
      ['Project', 'Tasks', 'Approved', 'Active', 'Completion %', 'Avg completion (h)', 'On-time %', 'Corrections', 'First assigned', 'Last completed'],
      ...data.projects.map((p) => [p.project, p.tasks, p.approved, p.active, p.completionRate, p.avgCompletionHours, p.onTimeRate, p.corrections, p.firstAssigned, p.lastCompleted]),
      [],
      ['Task', 'Project', 'Priority', 'Status', 'Due', 'Assigned', 'Submitted', 'Approved', 'Completion (h)', 'On time', 'Corrections'],
      ...data.recent.map((t) => [t.title, t.project, t.priority, t.status, t.dueDate, t.createdAt, t.submittedAt, t.reviewedAt, t.completionHours, t.onTime == null ? '' : t.onTime ? 'yes' : 'no', t.corrections]),
    ];
    const [head, ...rest] = lines;
    return sendFile(ctx, `${name}.csv`, 'text/csv; charset=utf-8', toCsv(head.map(String), rest));
  });
}
