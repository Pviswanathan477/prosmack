import { useEffect, useState } from 'react';
import { AlarmClock, CheckCircle2, Download, FileText, Send, Sparkles } from 'lucide-react';
import { api, download } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { cx, fmtDate, fmtTime, ymd } from '../lib/format';
import { Avatar, Badge, Button, Card, CardHeader, Empty, Field, Input, PageHeader, Progress, Spinner, Textarea } from '../components/ui';
import type { DailyReport, Task } from '../../shared/types';

export default function Reports() {
  const user = useUser();
  return user.role === 'employee' ? <EmployeeReports /> : <ManagerReports />;
}

function EmployeeReports() {
  const { can } = useAuth();
  const toast = useToast();
  const today = useAsync(() => api<{ date: string; report: DailyReport | null; pastDue: boolean }>('/reports/today'), []);
  const tasks = useAsync(() => (can({ employee: 'tasks' }) ? api<{ tasks: Task[] }>('/tasks?status=active') : Promise.resolve({ tasks: [] })), []);
  const history = useAsync(() => api<{ reports: DailyReport[] }>('/reports'), []);
  const [f, setF] = useState({ updatedStatus: '', progress: 0, description: '', notes: '', taskIds: [] as string[] });
  const [busy, setBusy] = useState('');

  useEffect(() => {
    const r = today.data?.report;
    if (r) setF({ updatedStatus: r.updatedStatus, progress: r.progress, description: r.description, notes: r.notes, taskIds: r.taskIds });
  }, [today.data]);

  const draft = async () => {
    setBusy('draft');
    try {
      const d = await api<any>('/ai/report-draft', { body: { hints: f.notes } });
      setF({ updatedStatus: d.updatedStatus, progress: d.progress, description: d.description, notes: d.notes || f.notes, taskIds: d.taskIds });
      toast.info(d.ai ? 'AI draft ready — review before submitting' : 'Draft prepared from your tasks');
    } catch (e) { toast.fromError(e); } finally { setBusy(''); }
  };
  const submit = async () => {
    setBusy('submit');
    try { await api('/reports/today', { method: 'PUT', body: f }); toast.success(today.data?.report ? 'Report updated' : 'Report submitted'); await today.reload(); await history.reload(); }
    catch (e) { toast.fromError(e, 'Could not submit report'); } finally { setBusy(''); }
  };

  const submitted = !!today.data?.report;
  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Daily 12:00 PM Report" subtitle={today.data ? `Report for ${fmtDate(today.data.date, { weekday: 'long', day: 'numeric', month: 'long' })}` : ''} />
      {today.data?.pastDue && !submitted && (
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <AlarmClock className="h-5 w-5 shrink-0" /><p className="text-sm"><b>It's past 12:00 PM.</b> Please submit today's progress report.</p>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader title={submitted ? 'Today’s report (submitted — you can still update it)' : 'Today’s report'} icon={submitted ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <FileText className="h-4 w-4" />}
            action={can({ employee: 'aiTools' }) ? <Button size="sm" variant="dark" loading={busy === 'draft'} icon={<Sparkles className="h-4 w-4 text-crimson" />} onClick={draft}>AI draft</Button> : undefined} />
          {today.loading ? <Spinner /> : (
            <div className="space-y-5 p-5">
              <Field label="Updated status"><Input value={f.updatedStatus} onChange={(e) => setF({ ...f, updatedStatus: e.target.value })} placeholder="e.g. Homepage design 70% done, starting mobile layouts" /></Field>
              <Field label={`Overall progress · ${f.progress}%`}>
                <input type="range" min={0} max={100} step={5} value={f.progress} onChange={(e) => setF({ ...f, progress: Number(e.target.value) })} className="h-11 w-full" />
              </Field>
              <Field label="Brief description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={5} placeholder="What you worked on this morning and what's planned for the afternoon." /></Field>
              <Field label="Additional notes"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} rows={3} placeholder="Blockers, help needed, next steps…" /></Field>
              {!!tasks.data?.tasks.length && (
                <Field label="Linked tasks">
                  <div className="space-y-1.5">
                    {tasks.data.tasks.map((t) => (
                      <label key={t.id} className="flex min-h-[44px] items-center gap-3 rounded-xl bg-gallery px-3">
                        <input type="checkbox" className="h-5 w-5 accent-crimson" checked={f.taskIds.includes(t.id)} onChange={(e) => setF({ ...f, taskIds: e.target.checked ? [...f.taskIds, t.id] : f.taskIds.filter((x) => x !== t.id) })} />
                        <span className="min-w-0 flex-1 truncate text-sm">{t.title}</span><span className="text-xs text-obsidian/50">{t.progress}%</span>
                      </label>
                    ))}
                  </div>
                </Field>
              )}
              <Button loading={busy === 'submit'} disabled={f.updatedStatus.length < 2 || f.description.length < 5} icon={<Send className="h-4 w-4" />} onClick={submit} className="w-full sm:w-auto">{submitted ? 'Update report' : 'Submit report'}</Button>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="This month" subtitle={`${history.data?.reports.length ?? 0} reports`} />
          {history.loading ? <Spinner /> : !history.data?.reports.length ? <p className="p-5 text-sm text-obsidian/50">No reports yet this month.</p> : (
            <ul className="max-h-[640px] divide-y divide-black/[.05] overflow-y-auto">
              {history.data.reports.map((r) => (
                <li key={r.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">{fmtDate(r.reportDate, { weekday: 'short', day: 'numeric', month: 'short' })}</p><Badge>{r.progress}%</Badge></div>
                  <p className="mt-0.5 line-clamp-2 text-xs text-obsidian/55">{r.updatedStatus}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}

function ManagerReports() {
  const { can } = useAuth();
  const toast = useToast();
  const [date, setDate] = useState(ymd());
  const status = useAsync(() => api<{ employees: any[] }>(`/reports/status?date=${date}`), [date]);
  const reports = useAsync(() => api<{ reports: DailyReport[] }>(`/reports?date=${date}`), [date]);
  const submitted = status.data?.employees.filter((e) => e.reportId).length ?? 0;
  const total = status.data?.employees.length ?? 0;

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="12:00 PM Progress Reports" subtitle="Daily updates from every employee."
        actions={can({ admin: 'exports' }) ? <>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => download(`/analytics/export?kind=reports&format=csv&month=${date.slice(0, 7)}`).catch((e) => toast.fromError(e))}>CSV</Button>
          <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => download(`/analytics/export?kind=reports&format=json&month=${date.slice(0, 7)}`).catch((e) => toast.fromError(e))}>JSON</Button>
        </> : undefined} />
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <div className="space-y-5">
          <Card className="p-5">
            <Field label="Date"><Input type="date" value={date} max={ymd()} onChange={(e) => setDate(e.target.value || ymd())} /></Field>
            <div className="mt-5 flex items-end justify-between"><p className="text-sm text-obsidian/60">Submitted</p><p className="font-serif text-3xl font-bold">{submitted}<span className="text-lg text-obsidian/40">/{total}</span></p></div>
            <Progress value={total ? (submitted / total) * 100 : 0} className="mt-2" tone="green" />
          </Card>
          <Card>
            <CardHeader title="Status board" />
            {status.loading ? <Spinner /> : (
              <ul className="divide-y divide-black/[.05]">
                {status.data?.employees.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-5 py-3">
                    <Avatar name={e.name} size={30} />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{e.name}</p><p className="text-[11px] text-obsidian/45">{e.reportId ? `at ${fmtTime(e.submittedAt)}` : e.department || '—'}</p></div>
                    {e.reportId ? <Badge tone="green">{e.progress}%</Badge> : <Badge tone="amber">Missing</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-3">
          {reports.loading ? <Spinner /> : !reports.data?.reports.length ? <Card><Empty icon={<FileText className="h-5 w-5" />} title="No reports for this date" /></Card> :
            reports.data.reports.map((r) => (
              <Card key={r.id} className="p-5">
                <div className="flex items-center gap-3">
                  <Avatar name={r.userName ?? '?'} />
                  <div className="min-w-0 flex-1"><p className="font-semibold">{r.userName}</p><p className="text-xs text-obsidian/50">Submitted {fmtTime(r.createdAt)}{r.updatedAt !== r.createdAt ? ` · updated ${fmtTime(r.updatedAt)}` : ''}</p></div>
                  <div className="w-28"><div className="flex justify-between text-xs"><span className="text-obsidian/50">Progress</span><b>{r.progress}%</b></div><Progress value={r.progress} className="mt-1" /></div>
                </div>
                <p className="mt-4 font-semibold">{r.updatedStatus}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-obsidian/70">{r.description}</p>
                {r.notes && <p className={cx('mt-3 whitespace-pre-wrap rounded-xl bg-gallery p-3 text-sm text-obsidian/70')}><b className="text-obsidian">Notes:</b> {r.notes}</p>}
                {r.taskIds.length > 0 && <p className="mt-2 text-xs text-obsidian/45">{r.taskIds.length} linked task(s)</p>}
              </Card>
            ))}
        </div>
      </div>
    </>
  );
}
