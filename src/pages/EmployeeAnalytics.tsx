import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlarmClock, ArrowDownRight, ArrowLeft, ArrowUpRight, CalendarCheck, CheckCircle2, ChevronLeft, ChevronRight, Clock, Download,
  FileCheck2, Gauge, ShieldCheck, Target, Timer,
} from 'lucide-react';
import { api, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { cx, fmtDate, ymd } from '../lib/format';
import { Avatar, Badge, Button, Card, CardHeader, Empty, ErrorNote, PageHeader, Select, Spinner, Stat, StatusBadge } from '../components/ui';
import type { PublicUser, TaskStatus } from '../../shared/types';

// Validated categorical slots (light surface): series-1 blue = this employee, series-2 orange = team average.
const EMP = '#257de0';
const TEAM = '#f47230';
const GRID = 'rgba(13,14,18,.06)';
const AXIS = { fontSize: 11, fill: 'rgba(13,14,18,.5)' };

type Period = 'month' | '3m' | '6m' | '12m' | 'all';
const PERIODS: { v: Period; label: string; short: string }[] = [
  { v: 'month', label: 'Month', short: 'Month' }, { v: '3m', label: '3 months', short: '3M' }, { v: '6m', label: '6 months', short: '6M' },
  { v: '12m', label: '12 months', short: '12M' }, { v: 'all', label: 'All time', short: 'All' },
];

/** 5.5 h · 1.8 days */
export function dur(h: number | null | undefined): string {
  if (h == null) return '—';
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 24) return `${Math.round(h * 10) / 10} h`;
  const days = Math.round((h / 24) * 10) / 10;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}
const pctS = (v: number | null | undefined) => (v == null ? '—' : `${v}%`);

function shiftMonth(m: string, d: number) {
  const [y, mo] = m.split('-').map(Number);
  const dt = new Date(y, mo - 1 + d, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

/** "vs team" line. Direction is spelled out in words so it never relies on colour alone. */
function VsTeam({ mine, team, lowerIsBetter, fmt }: { mine: number | null; team: number | null; lowerIsBetter?: boolean; fmt: (v: number | null) => string }) {
  if (mine == null || team == null) return <span>Team: {fmt(team)}</span>;
  if (mine === team) return <span>Same as team ({fmt(team)})</span>;
  const better = lowerIsBetter ? mine < team : mine > team;
  const Up = mine > team ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-1">
      <Up className={cx('h-3.5 w-3.5', better ? 'text-emerald-600' : 'text-crimson')} />
      {better ? 'Better' : 'Worse'} than team ({fmt(team)})
    </span>
  );
}

function ChartTip({ active, payload, label, fmt = (v: number) => String(v) }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-black/[.06] bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-obsidian">{label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-obsidian/70">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}: <b className="text-obsidian">{p.value == null ? '—' : fmt(p.value)}</b>
        </p>
      ))}
    </div>
  );
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <th className={cx('whitespace-nowrap px-4 py-3', right && 'text-right')}>{children}</th>;
}

export default function EmployeeAnalytics() {
  const { id } = useParams<{ id: string }>();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState<Period>(() => { try { return (localStorage.getItem('psk_emp_period') as Period) || 'month'; } catch { return 'month'; } });
  const [params] = useSearchParams();
  const [month, setMonth] = useState(() => (/^\d{4}-\d{2}$/.test(params.get('month') ?? '') ? params.get('month')! : ymd().slice(0, 7)));
  useEffect(() => { try { localStorage.setItem('psk_emp_period', period); } catch { /* ignore */ } }, [period]);

  const people = useAsync(() => api<{ users: PublicUser[] }>('/users'), []);
  const employees = useMemo(() => (people.data?.users ?? []).filter((u) => u.role === 'employee').sort((a, b) => a.name.localeCompare(b.name)), [people.data]);
  useEffect(() => { if (!id && employees.length) nav(`/crm/analytics/employee/${employees[0].id}`, { replace: true }); }, [id, employees]);

  const q = `period=${period}&month=${month}`;
  const data = useAsync(() => (id ? api<any>(`/analytics/employees/${id}?${q}`) : Promise.resolve(null)), [id, q]);
  const d = data.data;
  const s = d?.summary;
  const t = d?.team;
  const exp = (format: string) => download(`/analytics/employees/${id}/export?${q}&format=${format}`).catch((e) => toast.fromError(e));

  const trend = (d?.trend ?? []).map((x: any) => ({
    ...x, label: `${new Date(x.month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'short' })} '${x.month.slice(2, 4)}`,
    empDays: x.avgCompletionHours == null ? null : Math.round((x.avgCompletionHours / 24) * 10) / 10,
    teamDays: x.teamAvgCompletionHours == null ? null : Math.round((x.teamAvgCompletionHours / 24) * 10) / 10,
  }));
  const stages = s ? [
    { stage: 'Time to start', emp: s.avgStartHours, team: t.avgStartHours },
    { stage: 'Work time', emp: s.avgWorkHours, team: t.avgWorkHours },
    { stage: 'Review wait', emp: s.avgReviewHours, team: t.avgReviewHours },
  ] : [];
  const rangeLabel = d ? (d.range.start === d.range.end ? fmtDate(d.range.start, { day: 'numeric', month: 'short', year: 'numeric' })
    : `${fmtDate(d.range.start, { day: 'numeric', month: 'short', year: 'numeric' })} – ${fmtDate(d.range.end, { day: 'numeric', month: 'short', year: 'numeric' })}`) : '';

  return (
    <>
      <PageHeader eyebrow="Employee performance" title={d?.employee.name ?? 'Employee analysis'}
        subtitle={d ? [d.employee.designation, d.employee.department].filter(Boolean).join(' · ') || d.employee.loginId : 'Work, completion time and discipline for one person'}
        actions={<>
          <Link to="/crm/analytics" className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-obsidian/60 hover:bg-white hover:text-obsidian"><ArrowLeft className="h-4 w-4" />Team analytics</Link>
          {can({ admin: 'exports' }) && id && <>
            <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exp('csv')}>CSV</Button>
            <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exp('json')}>JSON</Button>
          </>}
        </>} />

      {/* Controls */}
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="lg:w-72">
          <Select aria-label="Employee" value={id ?? ''} onChange={(e) => nav(`/crm/analytics/employee/${e.target.value}`)}>
            {!employees.length && <option value="">Loading employees…</option>}
            {employees.map((u) => <option key={u.id} value={u.id}>{u.name}{u.status !== 'active' ? ` (${u.status})` : ''}</option>)}
          </Select>
        </div>
        <div role="tablist" aria-label="Period" className="grid grid-cols-5 gap-1 rounded-2xl bg-white p-1 ring-1 ring-black/[.08]">
          {PERIODS.map((p) => (
            <button key={p.v} role="tab" aria-selected={period === p.v} onClick={() => setPeriod(p.v)}
              className={cx('min-h-[40px] rounded-xl px-2 text-xs font-semibold sm:px-3 sm:text-sm', period === p.v ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:bg-gallery')}><span className="sm:hidden">{p.short}</span><span className="hidden sm:inline">{p.label}</span></button>
          ))}
        </div>
        {period !== 'all' && (
          <div className="flex items-center gap-1">
            <button onClick={() => setMonth(shiftMonth(month, -1))} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Earlier"><ChevronLeft className="h-4 w-4" /></button>
            <p className="min-w-[110px] text-center text-sm font-semibold">{period === 'month' ? 'Month of' : 'Ending'} {new Date(month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</p>
            <button onClick={() => setMonth(shiftMonth(month, 1))} disabled={month >= ymd().slice(0, 7)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10 disabled:opacity-40" aria-label="Later"><ChevronRight className="h-4 w-4" /></button>
          </div>
        )}
        {d && <p className="text-xs text-obsidian/50 lg:ml-auto">{rangeLabel} · {d.workdays} workdays</p>}
      </div>

      {people.error ? <ErrorNote error={people.error} onRetry={people.reload} />
        : !id ? (people.data && !employees.length ? <Card><Empty title="No employees yet" /></Card> : <Spinner />)
        : data.error ? <ErrorNote error={data.error} onRetry={data.reload} />
        : !d ? <Spinner label="Analysing…" /> : (
        <div className="space-y-5">
          {/* Headline numbers */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
            <Stat accent label="Tasks completed" value={`${s.approved} / ${s.tasks - s.trashed}`} hint={`${pctS(s.completionRate)} completion · team ${pctS(t.completionRate)}`} icon={<CheckCircle2 className="h-4 w-4" />} />
            <Stat label="Avg completion time" value={dur(s.avgCompletionHours)} hint={<VsTeam mine={s.avgCompletionHours} team={t.avgCompletionHours} lowerIsBetter fmt={dur} />} icon={<Timer className="h-4 w-4" />} />
            <Stat label="On-time delivery" value={pctS(s.onTimeRate)} hint={s.onTimeBase ? <VsTeam mine={s.onTimeRate} team={t.onTimeRate} fmt={pctS} /> : 'No tasks with due dates'} icon={<Target className="h-4 w-4" />} />
            <Stat label="First-time right" value={pctS(s.firstTimeRightRate)} hint={<VsTeam mine={s.firstTimeRightRate} team={t.firstTimeRightRate} fmt={pctS} />} icon={<ShieldCheck className="h-4 w-4" />} />
            <Stat label="Active now" value={s.active} hint={s.overdue ? `${s.overdue} overdue` : 'None overdue'} icon={<Gauge className="h-4 w-4" />} />
            <Stat label="Corrections" value={s.corrections} hint={`${s.trashed} trashed`} icon={<AlarmClock className="h-4 w-4" />} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Where the time goes" subtitle="Average hours per task stage, compared with the team" />
              <div className="h-60 p-3 pr-5">
                <ResponsiveContainer>
                  <BarChart data={stages} layout="vertical" margin={{ top: 4, left: 10, right: 10, bottom: 0 }} barGap={2}>
                    <CartesianGrid horizontal={false} stroke={GRID} />
                    <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} unit=" h" />
                    <YAxis type="category" dataKey="stage" tick={AXIS} tickLine={false} axisLine={false} width={92} />
                    <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip fmt={dur} />} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'rgba(13,14,18,.7)' }} />
                    <Bar dataKey="emp" name={d.employee.name.split(' ')[0]} fill={EMP} radius={[0, 4, 4, 0]} maxBarSize={16} />
                    <Bar dataKey="team" name="Team average" fill={TEAM} radius={[0, 4, 4, 0]} maxBarSize={16} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-3 border-t border-black/[.06] text-center text-xs">
                {[['Median', s.medianCompletionHours], ['Fastest', s.fastestHours], ['Slowest', s.slowestHours]].map(([l, v]) => (
                  <div key={l as string} className="p-3"><p className="text-obsidian/50">{l} completion</p><p className="mt-0.5 text-sm font-semibold">{dur(v as number | null)}</p></div>
                ))}
              </div>
            </Card>

            <Card>
              <CardHeader title="Average completion time by month" subtitle="Days from assignment to approval" />
              <div className="h-72 p-3 pr-5">
                <ResponsiveContainer>
                  <BarChart data={trend} margin={{ top: 8, left: -14, right: 0, bottom: 0 }} barGap={2}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis tick={AXIS} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip fmt={(v: number) => `${v} days`} />} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'rgba(13,14,18,.7)' }} />
                    <Bar dataKey="empDays" name={d.employee.name.split(' ')[0]} fill={EMP} radius={[4, 4, 0, 0]} maxBarSize={18} />
                    <Bar dataKey="teamDays" name="Team average" fill={TEAM} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card>
            <CardHeader title="Tasks completed per month" subtitle="Approved tasks" />
            <div className="h-56 p-3 pr-5">
              <ResponsiveContainer>
                <BarChart data={trend} margin={{ top: 8, left: -18, right: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                  <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip />} />
                  <Bar dataKey="approved" name="Approved" fill={EMP} radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Projects */}
          <Card>
            <CardHeader title="By project" subtitle="Work and completion time for each project" />
            {!d.projects.length ? <Empty title="No tasks in this period" /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gallery/60 text-left text-[11px] font-bold uppercase tracking-wider text-obsidian/50">
                    <tr><Th>Project</Th><Th right>Tasks</Th><Th right>Done</Th><Th right>Active</Th><Th right>Completion</Th><Th right>Avg completion</Th><Th right>Avg work time</Th><Th right>On time</Th><Th right>Corrections</Th><Th>First assigned</Th><Th>Last completed</Th></tr>
                  </thead>
                  <tbody className="divide-y divide-black/[.05]">
                    {d.projects.map((p: any) => (
                      <tr key={p.project}>
                        <td className="whitespace-nowrap px-4 py-3 font-semibold">{p.project}{p.overdue > 0 && <Badge tone="red" className="ml-2">{p.overdue} overdue</Badge>}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{p.tasks}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{p.approved}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{p.active}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{pctS(p.completionRate)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{dur(p.avgCompletionHours)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{dur(p.avgWorkHours)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{pctS(p.onTimeRate)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{p.corrections}</td>
                        <td className="whitespace-nowrap px-4 py-3">{fmtDate(p.firstAssigned)}</td>
                        <td className="whitespace-nowrap px-4 py-3">{p.lastCompleted ? fmtDate(p.lastCompleted) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card>
              <CardHeader title="By priority" icon={<Gauge className="h-4 w-4" />} />
              {!d.priorities.length ? <Empty title="No tasks" /> : (
                <div className="divide-y divide-black/[.05]">
                  {d.priorities.map((p: any) => (
                    <div key={p.priority} className="flex items-center gap-3 px-5 py-3 text-sm">
                      <Badge tone={p.priority === 'urgent' ? 'red' : p.priority === 'high' ? 'amber' : p.priority === 'medium' ? 'blue' : 'gray'} className="capitalize">{p.priority}</Badge>
                      <span className="flex-1 text-obsidian/60">{p.approved}/{p.tasks} done</span>
                      <span className="font-semibold tabular-nums">{dur(p.avgCompletionHours)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <CardHeader title="Attendance" icon={<CalendarCheck className="h-4 w-4" />} />
              <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
                <div><dt className="text-xs text-obsidian/50">Days present</dt><dd className="font-semibold">{d.attendance.daysPresent} / {d.workdays} <span className="font-normal text-obsidian/50">({pctS(d.attendance.attendanceRate)})</span></dd></div>
                <div><dt className="text-xs text-obsidian/50">Hours logged</dt><dd className="font-semibold">{d.attendance.hours ?? 0} h</dd></div>
                <div><dt className="text-xs text-obsidian/50">Avg per day</dt><dd className="font-semibold">{d.attendance.avgHoursPerDay != null ? `${d.attendance.avgHoursPerDay} h` : '—'}</dd><dd className="text-xs text-obsidian/50">Team {d.attendance.teamAvgHoursPerDay ?? '—'} h</dd></div>
                <div><dt className="text-xs text-obsidian/50">Usual login / logoff</dt><dd className="font-semibold">{d.attendance.avgLogin ? `${d.attendance.avgLogin} – ${d.attendance.avgLogoff ?? '…'}` : '—'}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-obsidian/50">Shifts by mode</dt><dd className="mt-1 flex flex-wrap gap-1.5">
                  <Badge>Office {d.attendance.modes.office}</Badge><Badge>Remote {d.attendance.modes.remote}</Badge><Badge>Field {d.attendance.modes.field}</Badge>
                </dd></div>
              </dl>
            </Card>

            <Card>
              <CardHeader title="12 PM reports" icon={<FileCheck2 className="h-4 w-4" />} />
              <dl className="grid grid-cols-2 gap-4 p-5 text-sm">
                <div><dt className="text-xs text-obsidian/50">Submitted</dt><dd className="font-semibold">{d.reports.submitted} / {d.reports.expected}</dd></div>
                <div><dt className="text-xs text-obsidian/50">Compliance</dt><dd className="font-semibold">{pctS(d.reports.compliance)}</dd><dd className="text-xs text-obsidian/50"><VsTeam mine={d.reports.compliance} team={d.reports.teamCompliance} fmt={pctS} /></dd></div>
                <div><dt className="text-xs text-obsidian/50">Filed by 12 PM</dt><dd className="font-semibold">{pctS(d.reports.byNoonRate)}</dd></div>
                <div><dt className="text-xs text-obsidian/50">Avg reported progress</dt><dd className="font-semibold">{pctS(d.reports.avgProgress)}</dd></div>
              </dl>
            </Card>
          </div>

          {/* Task log */}
          <Card>
            <CardHeader title="Task log" subtitle="Most recent first" icon={<Clock className="h-4 w-4" />} />
            {!d.recent.length ? <Empty title="No tasks in this period" /> : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-gallery/60 text-left text-[11px] font-bold uppercase tracking-wider text-obsidian/50">
                    <tr><Th>Task</Th><Th>Status</Th><Th>Assigned</Th><Th>Due</Th><Th>Approved</Th><Th right>Completion</Th><Th>On time</Th><Th right>Corrections</Th></tr>
                  </thead>
                  <tbody className="divide-y divide-black/[.05]">
                    {d.recent.map((r: any) => (
                      <tr key={r.id}>
                        <td className="px-4 py-3"><p className="font-semibold">{r.title}</p><p className="text-xs text-obsidian/45">{r.project} · <span className="capitalize">{r.priority}</span></p></td>
                        <td className="whitespace-nowrap px-4 py-3"><StatusBadge status={r.status as TaskStatus} />{r.overdue && <Badge tone="red" className="ml-1">Overdue</Badge>}</td>
                        <td className="whitespace-nowrap px-4 py-3">{fmtDate(r.createdAt)}</td>
                        <td className="whitespace-nowrap px-4 py-3">{r.dueDate ? fmtDate(r.dueDate) : '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3">{r.reviewedAt && r.status === 'approved' ? fmtDate(r.reviewedAt) : '—'}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{dur(r.completionHours)}</td>
                        <td className="px-4 py-3">{r.onTime == null ? '—' : r.onTime ? <Badge tone="green">On time</Badge> : <Badge tone="red">Late</Badge>}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{r.corrections}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}
      {d && <div className="mt-5 flex items-center gap-3 text-xs text-obsidian/45"><Avatar name={d.employee.name} size={24} />Team comparison uses all {t.employees} active employees over the same period.</div>}
    </>
  );
}
