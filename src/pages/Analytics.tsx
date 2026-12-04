import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, Download, FileCheck2, Hourglass, Timer, UserSearch } from 'lucide-react';
import { api, download } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { ymd } from '../lib/format';
import { Button, Card, CardHeader, Empty, ErrorNote, PageHeader, Spinner, Stat } from '../components/ui';

// Validated categorical slots (light surface): series-1 blue, series-2 orange.
const SERIES_1 = '#257de0';
const SERIES_2 = '#f47230';
const GRID = 'rgba(13,14,18,.06)';
const AXIS = { fontSize: 11, fill: 'rgba(13,14,18,.5)' };

function shiftMonth(m: string, d: number) {
  const [y, mo] = m.split('-').map(Number);
  const dt = new Date(y, mo - 1 + d, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function ChartTip({ active, payload, label, unit = '' }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-black/[.06] bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-obsidian">{label}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-obsidian/70">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}: <b className="text-obsidian">{p.value}{unit}</b>
        </p>
      ))}
    </div>
  );
}

export default function Analytics() {
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [month, setMonth] = useState(ymd().slice(0, 7));
  const data = useAsync(() => api<any>(`/analytics?month=${month}`), [month]);
  const d = data.data;
  const k = d?.kpis;
  const exp = (kind: string, format: string) => download(`/analytics/export?kind=${kind}&format=${format}&month=${month}`).catch((e) => toast.fromError(e));
  const daily = (d?.daily ?? []).map((x: any) => ({ ...x, label: String(Number(x.date.slice(8))) }));
  const emps = (d?.perEmployee ?? []).map((e: any) => ({ ...e, short: e.name.split(' ')[0] }));
  const monthLabel = new Date(month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Monthly Analytics" subtitle="Throughput, turnaround, attendance and reporting compliance."
        actions={<>
          <Link to="/crm/analytics/employee" className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-obsidian px-4 text-sm font-semibold text-white hover:bg-obsidian-800"><UserSearch className="h-4 w-4" />Analyse an employee</Link>
          {can({ admin: 'exports' }) && <>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exp('analytics', 'csv')}>Analytics CSV</Button>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exp('analytics', 'json')}>JSON</Button>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exp('tasks', 'csv')}>Tasks CSV</Button>
          </>}
        </>} />

      <div className="mb-5 flex items-center gap-2">
        <button onClick={() => setMonth(shiftMonth(month, -1))} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
        <p className="min-w-[160px] text-center font-serif text-lg font-bold">{monthLabel}</p>
        <button onClick={() => setMonth(shiftMonth(month, 1))} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
      </div>

      {data.error ? <ErrorNote error={data.error} onRetry={data.reload} /> : !d ? <Spinner /> : (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat accent label="Approved" value={k.tasksApproved} hint={`${k.tasksCreated} created`} icon={<CheckCircle2 className="h-4 w-4" />} />
            <Stat label="Avg turnaround" value={k.avgTurnaroundHours != null ? `${k.avgTurnaroundHours}h` : '—'} hint={k.avgTurnaroundDays != null ? `${k.avgTurnaroundDays} days` : 'assign → approve'} icon={<Timer className="h-4 w-4" />} />
            <Stat label="Pending review" value={k.pendingReview} hint={`${k.corrections} in correction`} icon={<Hourglass className="h-4 w-4" />} />
            <Stat label="Hours logged" value={k.attendanceHours} hint={`${k.avgHoursPerDay} h / person-day`} icon={<Clock className="h-4 w-4" />} />
            <Stat label="Report compliance" value={`${k.reportCompliance}%`} hint={`${k.reportsSubmitted} reports`} icon={<FileCheck2 className="h-4 w-4" />} />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Tasks approved per day" subtitle={monthLabel} />
              <div className="h-64 p-3 pr-5">
                <ResponsiveContainer>
                  <BarChart data={daily} margin={{ top: 8, left: -18, right: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                    <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip />} labelFormatter={(l) => `Day ${l}`} />
                    <Bar dataKey="approved" name="Approved" fill={SERIES_1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card>
              <CardHeader title="Team hours per day" subtitle="From shift logins" />
              <div className="h-64 p-3 pr-5">
                <ResponsiveContainer>
                  <BarChart data={daily} margin={{ top: 8, left: -18, right: 0, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={8} />
                    <YAxis tick={AXIS} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip unit=" h" />} />
                    <Bar dataKey="hours" name="Hours" fill={SERIES_1} radius={[4, 4, 0, 0]} maxBarSize={18} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <Card>
            <CardHeader title="Per-employee performance" subtitle="Assigned vs approved this month · select a row for the full individual analysis" />
            {!emps.length ? <Empty title="No employees yet" /> : (
              <div className="h-72 p-3 pr-5">
                <ResponsiveContainer>
                  <BarChart data={emps} margin={{ top: 8, left: -18, right: 0, bottom: 0 }} barGap={2}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="short" tick={AXIS} tickLine={false} axisLine={false} interval={0} />
                    <YAxis allowDecimals={false} tick={AXIS} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: 'rgba(13,14,18,.04)' }} content={<ChartTip />} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'rgba(13,14,18,.7)' }} />
                    <Bar dataKey="assigned" name="Assigned" fill={SERIES_1} radius={[4, 4, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="approved" name="Approved" fill={SERIES_2} radius={[4, 4, 0, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <div className="overflow-x-auto border-t border-black/[.06]">
              <table className="min-w-full text-sm">
                <thead className="bg-gallery/60 text-left text-[11px] font-bold uppercase tracking-wider text-obsidian/50">
                  <tr>{['Employee', 'Assigned', 'Approved', 'Corrections', 'Active', 'Avg turnaround', 'Hours', 'Days', 'Reports', 'Avg report %'].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-black/[.05]">
                  {emps.map((e: any) => (
                    <tr key={e.id} tabIndex={0} role="link" aria-label={`Analyse ${e.name}`} className="cursor-pointer hover:bg-gallery/70 focus:bg-gallery/70 focus:outline-none"
                      onClick={() => nav(`/crm/analytics/employee/${e.id}?month=${month}`)} onKeyDown={(ev) => { if (ev.key === 'Enter') nav(`/crm/analytics/employee/${e.id}`); }}>
                      <td className="whitespace-nowrap px-4 py-3"><p className="font-semibold text-sky-700 underline-offset-2 hover:underline">{e.name}</p><p className="text-xs text-obsidian/45">{e.designation || e.department || '—'}</p></td>
                      <td className="px-4 py-3">{e.assigned}</td><td className="px-4 py-3">{e.approved}</td><td className="px-4 py-3">{e.corrections}</td>
                      <td className="px-4 py-3">{e.active}/3</td><td className="whitespace-nowrap px-4 py-3">{e.avgTurnaroundHours != null ? `${e.avgTurnaroundHours} h` : '—'}</td>
                      <td className="px-4 py-3">{e.attendanceHours}</td><td className="px-4 py-3">{e.daysPresent}</td><td className="px-4 py-3">{e.reports}</td><td className="px-4 py-3">{e.avgReportProgress ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
