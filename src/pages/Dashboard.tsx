import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, CalendarDays, CheckCircle2, ClipboardList, Clock, FileCheck2, Hourglass, UserCheck, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { DAYS_FULL, fmtDate, greeting, mondayOf, ymd } from '../lib/format';
import { Avatar, Badge, Card, CardHeader, Empty, PageHeader, Progress, Spinner, Stat, StatusBadge } from '../components/ui';
import { ShiftCard } from '../components/ShiftCard';
import { NoonBanner } from '../components/NoonBanner';
import type { ScheduleItem, Task } from '../../shared/types';

function EmployeeDashboard() {
  const user = useUser();
  const { can } = useAuth();
  const today = ymd();
  const dayIdx = (new Date().getDay() + 6) % 7;
  const tasks = useAsync(() => (can({ employee: 'tasks' }) ? api<{ tasks: Task[] }>('/tasks') : Promise.resolve({ tasks: [] })), []);
  const sched = useAsync(() => (can({ employee: 'schedule' }) ? api<{ items: ScheduleItem[] }>(`/schedules?weekStart=${mondayOf(today)}`) : Promise.resolve({ items: [] })), []);
  const active = tasks.data?.tasks.filter((t) => ['assigned', 'in_progress', 'correction', 'submitted'].includes(t.status)) ?? [];
  const todays = sched.data?.items.filter((i) => i.day === dayIdx) ?? [];

  return (
    <>
      <PageHeader eyebrow={new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} title={`${greeting()}, ${user.name.split(' ')[0]}`} subtitle="Here's your day at a glance." />
      {can({ employee: 'reports' }) && <NoonBanner />}
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-5 lg:col-span-2">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Active" value={active.length} hint="of 3 max" icon={<ClipboardList className="h-4 w-4" />} accent />
            <Stat label="In review" value={active.filter((t) => t.status === 'submitted').length} icon={<Hourglass className="h-4 w-4" />} />
            <Stat label="Corrections" value={active.filter((t) => t.status === 'correction').length} icon={<AlertCircle className="h-4 w-4" />} />
            <Stat label="Approved" value={tasks.data?.tasks.filter((t) => t.status === 'approved').length ?? 0} icon={<CheckCircle2 className="h-4 w-4" />} />
          </div>
          <Card>
            <CardHeader title="My active tasks" icon={<ClipboardList className="h-4 w-4" />} action={<Link to="/crm/tasks" className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-crimson">Open <ArrowRight className="h-4 w-4" /></Link>} />
            {tasks.loading ? <Spinner /> : !active.length ? <Empty icon={<UserCheck className="h-5 w-5" />} title="You're available" message="No active projects. Your team lead has been notified." /> : (
              <ul className="divide-y divide-black/[.05]">
                {active.map((t) => (
                  <li key={t.id} className="px-5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{t.title}</p>
                        <p className="text-xs text-obsidian/50">{t.project || 'General'}{t.dueDate ? ` · due ${fmtDate(t.dueDate)}` : ''}</p>
                      </div>
                      <StatusBadge status={t.status} />
                    </div>
                    <div className="mt-3 flex items-center gap-3"><Progress value={t.progress} /><span className="w-10 text-right text-xs font-semibold">{t.progress}%</span></div>
                    {t.status === 'correction' && t.feedback && <p className="mt-2 rounded-lg bg-crimson-50 px-3 py-2 text-xs text-crimson">Feedback: {t.feedback}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-5">
          {can({ employee: 'attendance' }) && <ShiftCard />}
          {can({ employee: 'schedule' }) && (
            <Card>
              <CardHeader title={`Today · ${DAYS_FULL[dayIdx] ?? 'Sunday'}`} subtitle="Weekly milestones" icon={<CalendarDays className="h-4 w-4" />} />
              {sched.loading ? <Spinner /> : !todays.length ? <p className="px-5 py-6 text-sm text-obsidian/50">No milestones planned for today.</p> : (
                <ul className="space-y-3 p-5">
                  {todays.map((i) => (
                    <li key={i.id}>
                      <p className="text-sm font-medium">{i.title}</p>
                      <div className="mt-1.5 flex items-center gap-2"><Progress value={i.progress} tone="dark" /><span className="text-xs">{i.progress}%</span></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function ManagerDashboard() {
  const user = useUser();
  const { can } = useAuth();
  const analytics = useAsync(() => (can({ admin: 'analytics' }) ? api<any>('/analytics') : Promise.resolve(null)), []);
  const review = useAsync(() => (can({ admin: 'tasks' }) ? api<{ tasks: Task[] }>('/tasks?status=submitted') : Promise.resolve({ tasks: [] })), []);
  const dir = useAsync(() => api<{ users: any[] }>('/directory'), []);
  const status = useAsync(() => (can({ admin: 'reports' }) ? api<{ employees: any[] }>('/reports/status') : Promise.resolve({ employees: [] })), []);
  const available = dir.data?.users.filter((u) => u.activeTasks === 0) ?? [];
  const k = analytics.data?.kpis;
  const missing = status.data?.employees.filter((e) => !e.reportId) ?? [];

  return (
    <>
      <PageHeader eyebrow={user.role === 'developer' ? 'Master Controller' : 'Operations'} title={`${greeting()}, ${user.name.split(' ')[0]}`} subtitle="Team pulse for today." />
      {k && (
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat accent label="Active tasks" value={k.activeTasks} hint={`${k.pendingReview} awaiting review`} icon={<ClipboardList className="h-4 w-4" />} />
          <Stat label="Approved (month)" value={k.tasksApproved} hint={k.avgTurnaroundDays != null ? `avg ${k.avgTurnaroundDays} d turnaround` : 'no approvals yet'} icon={<CheckCircle2 className="h-4 w-4" />} />
          <Stat label="Hours logged" value={k.attendanceHours} hint={`${k.avgHoursPerDay} h per person-day`} icon={<Clock className="h-4 w-4" />} />
          <Stat label="Report compliance" value={`${k.reportCompliance}%`} hint={`${k.activeEmployees} active employees`} icon={<FileCheck2 className="h-4 w-4" />} />
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Awaiting your review" subtitle="Submitted work" icon={<Hourglass className="h-4 w-4" />} action={<Link to="/crm/tasks?status=submitted" className="flex min-h-[44px] items-center gap-1 text-sm font-semibold text-crimson">Review <ArrowRight className="h-4 w-4" /></Link>} />
          {review.loading ? <Spinner /> : !review.data?.tasks.length ? <Empty icon={<CheckCircle2 className="h-5 w-5" />} title="Nothing to review" message="Submitted tasks will appear here." /> : (
            <ul className="divide-y divide-black/[.05]">
              {review.data.tasks.slice(0, 6).map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-5 py-3.5">
                  <Avatar name={t.assigneeName ?? '?'} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{t.title}</p>
                    <p className="truncate text-xs text-obsidian/50">{t.assigneeName} · {t.project || 'General'}</p>
                  </div>
                  <StatusBadge status={t.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Available now" subtitle="0 active projects" icon={<UserCheck className="h-4 w-4" />} />
            {dir.loading ? <Spinner /> : !available.length ? <p className="px-5 py-6 text-sm text-obsidian/50">Everyone has work assigned.</p> : (
              <ul className="space-y-2 p-4">
                {available.map((u) => (
                  <li key={u.id} className="flex items-center gap-3 rounded-xl bg-emerald-50/60 p-2.5">
                    <Avatar name={u.name} size={30} />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{u.name}</p><p className="truncate text-xs text-obsidian/50">{u.designation || u.department || 'Employee'}</p></div>
                    <Badge tone="green">Available</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {can({ admin: 'reports' }) && (
            <Card>
              <CardHeader title="Today's 12 PM reports" subtitle={`${(status.data?.employees.length ?? 0) - missing.length}/${status.data?.employees.length ?? 0} submitted`} icon={<Users className="h-4 w-4" />} />
              <div className="p-4">
                {missing.length ? (
                  <div className="flex flex-wrap gap-1.5">{missing.map((m) => <Badge key={m.id} tone="amber">{m.name}</Badge>)}</div>
                ) : <p className="text-sm text-emerald-700">Everyone has reported today 🎉</p>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

export default function Dashboard() {
  const user = useUser();
  return user.role === 'employee' ? <EmployeeDashboard /> : <ManagerDashboard />;
}
