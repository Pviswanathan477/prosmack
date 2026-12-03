import { db } from '../lib/db.js';
import { monthStr, oneOf, sendFile, type Router } from '../lib/http.js';
import { requireFeature } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { currentMonth, monthRange, APP_TZ, dateIn } from '../lib/time.js';
import { toCsv } from '../lib/csv.js';
import { ACTIVE_TASK_STATUSES } from '../../shared/types.js';

function workdaysBetween(start: string, end: string): number {
  let n = 0;
  for (let d = new Date(start + 'T00:00:00Z'); d <= new Date(end + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) n++;
  return n;
}

export async function computeAnalytics(month: string) {
  const sql = db();
  const { start, end } = monthRange(month);
  const today = dateIn(APP_TZ);
  const effectiveEnd = end < today ? end : today < start ? start : today;
  const startTs = `${start}T00:00:00Z`;
  const endTs = `${end}T23:59:59.999Z`;

  const [k] = await sql`select
      count(*) filter (where created_at between ${startTs} and ${endTs})::int as created,
      count(*) filter (where status = 'approved' and reviewed_at between ${startTs} and ${endTs})::int as approved,
      count(*) filter (where status = 'submitted')::int as pending_review,
      count(*) filter (where status = 'correction')::int as corrections,
      count(*) filter (where status = 'trashed' and reviewed_at between ${startTs} and ${endTs})::int as trashed,
      count(*) filter (where status in ${sql(ACTIVE_TASK_STATUSES)})::int as active,
      avg(extract(epoch from (reviewed_at - created_at)) / 3600) filter (where status = 'approved' and reviewed_at between ${startTs} and ${endTs}) as avg_turnaround_hours,
      avg(extract(epoch from (submitted_at - created_at)) / 3600) filter (where submitted_at between ${startTs} and ${endTs}) as avg_submit_hours
    from tasks`;

  const [att] = await sql`select coalesce(sum(duration_minutes),0)::int as minutes, count(distinct (user_id, work_date))::int as person_days
    from attendance where work_date between ${start} and ${end}`;
  const [{ employees }] = await sql`select count(*)::int as employees from users where role = 'employee' and status = 'active'`;
  const [{ reports }] = await sql`select count(*)::int as reports from reports where report_date between ${start} and ${end}`;
  const expectedReports = employees * workdaysBetween(start, effectiveEnd);

  const perEmployee = await sql`select u.id, u.name, u.department, u.designation,
      (select count(*)::int from tasks t where t.assignee_id = u.id and t.created_at between ${startTs} and ${endTs}) as assigned,
      (select count(*)::int from tasks t where t.assignee_id = u.id and t.status = 'approved' and t.reviewed_at between ${startTs} and ${endTs}) as approved,
      (select count(*)::int from task_events e join tasks t on t.id = e.task_id where t.assignee_id = u.id and e.action = 'correction' and e.created_at between ${startTs} and ${endTs}) as corrections,
      (select count(*)::int from tasks t where t.assignee_id = u.id and t.status in ${sql(ACTIVE_TASK_STATUSES)}) as active,
      (select round(avg(extract(epoch from (t.reviewed_at - t.created_at)) / 3600)::numeric, 1) from tasks t where t.assignee_id = u.id and t.status = 'approved' and t.reviewed_at between ${startTs} and ${endTs}) as avg_turnaround_hours,
      (select coalesce(sum(a.duration_minutes),0)::int from attendance a where a.user_id = u.id and a.work_date between ${start} and ${end}) as attendance_minutes,
      (select count(distinct a.work_date)::int from attendance a where a.user_id = u.id and a.work_date between ${start} and ${end}) as days_present,
      (select count(*)::int from reports r where r.user_id = u.id and r.report_date between ${start} and ${end}) as reports,
      (select round(avg(r.progress))::int from reports r where r.user_id = u.id and r.report_date between ${start} and ${end}) as avg_report_progress
    from users u where u.role = 'employee' order by u.name`;

  const daily = await sql`select d::date::text as date,
      (select count(*)::int from tasks t where t.status = 'approved' and t.reviewed_at::date = d::date) as approved,
      (select count(*)::int from tasks t where t.created_at::date = d::date) as created,
      (select round(coalesce(sum(a.duration_minutes),0) / 60.0, 1)::float from attendance a where a.work_date = d::date) as hours,
      (select count(*)::int from reports r where r.report_date = d::date) as reports
    from generate_series(${start}::date, ${end}::date, interval '1 day') d order by d`;

  const byStatus = await sql`select status, count(*)::int as count from tasks group by status`;

  const hours = (v: unknown) => (v == null ? null : Math.round(Number(v) * 10) / 10);
  return {
    month,
    kpis: {
      tasksCreated: k.created, tasksApproved: k.approved, pendingReview: k.pendingReview, corrections: k.corrections, trashed: k.trashed,
      activeTasks: k.active,
      avgTurnaroundHours: hours(k.avgTurnaroundHours), avgTurnaroundDays: k.avgTurnaroundHours == null ? null : Math.round((Number(k.avgTurnaroundHours) / 24) * 10) / 10,
      avgSubmitHours: hours(k.avgSubmitHours),
      attendanceHours: Math.round((att.minutes / 60) * 10) / 10,
      avgHoursPerDay: att.personDays ? Math.round((att.minutes / 60 / att.personDays) * 10) / 10 : 0,
      activeEmployees: employees,
      reportsSubmitted: reports,
      reportCompliance: expectedReports ? Math.min(100, Math.round((reports / expectedReports) * 100)) : 0,
    },
    perEmployee: perEmployee.map((e: any) => ({
      ...e, avgTurnaroundHours: e.avgTurnaroundHours == null ? null : Number(e.avgTurnaroundHours),
      attendanceHours: Math.round((e.attendanceMinutes / 60) * 10) / 10,
    })),
    daily,
    byStatus,
  };
}

export function analyticsRoutes(r: Router) {
  r.get('/analytics', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'analytics' });
    return computeAnalytics(monthStr(ctx.query.get('month'), currentMonth(u.timezone)));
  });

  r.get('/analytics/export', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'exports' });
    const month = monthStr(ctx.query.get('month'), currentMonth(u.timezone));
    const format = oneOf(ctx.query.get('format'), 'format', ['csv', 'json'] as const, 'csv');
    const kind = oneOf(ctx.query.get('kind'), 'kind', ['analytics', 'tasks', 'reports'] as const, 'analytics');
    const sql = db();
    const { start, end } = monthRange(month);
    await audit(ctx, `export.${kind}_${format}`, month);

    if (kind === 'tasks') {
      const rows = await sql`select t.title, t.project, t.priority, a.name as assignee, t.status, t.progress, t.due_date, t.created_at, t.submitted_at, t.reviewed_at,
          round((extract(epoch from (t.reviewed_at - t.created_at)) / 3600)::numeric, 1) as turnaround_hours, t.feedback, t.employee_notes
        from tasks t join users a on a.id = t.assignee_id where t.created_at between ${start + 'T00:00:00Z'} and ${end + 'T23:59:59Z'} order by t.created_at`;
      if (format === 'json') return sendFile(ctx, `prosmack-tasks-${month}.json`, 'application/json', JSON.stringify(rows, null, 2));
      return sendFile(ctx, `prosmack-tasks-${month}.csv`, 'text/csv; charset=utf-8', toCsv(
        ['Title', 'Project', 'Priority', 'Assignee', 'Status', 'Progress %', 'Due', 'Created', 'Submitted', 'Reviewed', 'Turnaround (h)', 'Feedback', 'Employee notes'],
        rows.map((r: any) => [r.title, r.project, r.priority, r.assignee, r.status, r.progress, r.dueDate, r.createdAt, r.submittedAt, r.reviewedAt, r.turnaroundHours, r.feedback, r.employeeNotes])));
    }
    if (kind === 'reports') {
      const rows = await sql`select r.report_date, u.name, r.updated_status, r.progress, r.description, r.notes, r.created_at
        from reports r join users u on u.id = r.user_id where r.report_date between ${start} and ${end} order by r.report_date, u.name`;
      if (format === 'json') return sendFile(ctx, `prosmack-reports-${month}.json`, 'application/json', JSON.stringify(rows, null, 2));
      return sendFile(ctx, `prosmack-reports-${month}.csv`, 'text/csv; charset=utf-8', toCsv(
        ['Date', 'Employee', 'Updated status', 'Progress %', 'Description', 'Notes', 'Submitted at'],
        rows.map((r: any) => [r.reportDate, r.name, r.updatedStatus, r.progress, r.description, r.notes, r.createdAt])));
    }
    const data = await computeAnalytics(month);
    if (format === 'json') return sendFile(ctx, `prosmack-analytics-${month}.json`, 'application/json', JSON.stringify(data, null, 2));
    return sendFile(ctx, `prosmack-analytics-${month}.csv`, 'text/csv; charset=utf-8', toCsv(
      ['Employee', 'Department', 'Designation', 'Assigned', 'Approved', 'Corrections', 'Active', 'Avg turnaround (h)', 'Attendance (h)', 'Days present', 'Reports', 'Avg report progress %'],
      data.perEmployee.map((e: any) => [e.name, e.department, e.designation, e.assigned, e.approved, e.corrections, e.active, e.avgTurnaroundHours, e.attendanceHours, e.daysPresent, e.reports, e.avgReportProgress])));
  });
}
