import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Clock, CloudUpload, Download, Eye, FileText, HardDrive, Lock, Paperclip,
  Plus, RotateCcw, Send, Trash2, X,
} from 'lucide-react';
import { api } from '../lib/api';
import { useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { addDays, bytes, cx, fmtDate, fmtDateTime, ymd } from '../lib/format';
import { driveConfigured, uploadTaskFile } from '../lib/drive';
import { ddmmyyyy, fetchStagedBlob, uploadReportFile, type WorkReport as Report, type WRFile, type WRItem } from '../lib/workReports';
import { Avatar, Badge, Button, Card, CardHeader, Empty, ErrorNote, Field, Input, PageHeader, Spinner, Tabs, Textarea } from '../components/ui';
import { DocViewer, type ViewerFile } from '../components/DocViewer';
import { DriveConnectButton, InAppBrowserWarning, useDriveConnected } from '../components/DriveConnect';

const ITEM_TONE = { pending: 'amber', approved: 'green', rejected: 'red' } as const;
const ITEM_LABEL = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Changes requested' } as const;

export default function WorkReportPage() {
  const user = useUser();
  return user.role === 'employee' ? <EmployeeView /> : <ReviewerView />;
}

// ───────────────────────────── shared bits ─────────────────────────────

function useViewer() {
  const toast = useToast();
  const [file, setFile] = useState<ViewerFile | null>(null);
  const open = async (f: WRFile) => {
    if (f.status === 'in_drive') { setFile({ name: f.name, mimeType: f.mimeType, driveId: f.driveFileId ?? undefined, webViewLink: f.driveLink ?? undefined }); return; }
    try { setFile({ name: f.name, mimeType: f.mimeType, blob: await fetchStagedBlob(f.id) }); } catch (e) { toast.fromError(e); }
  };
  const save = async (f: WRFile) => {
    try {
      const blob = await fetchStagedBlob(f.id);
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: f.name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast.fromError(e); }
  };
  return { file, open, save, close: () => setFile(null) };
}

function FileRow({ f, onView, onSave, onRemove }: { f: WRFile; onView: () => void; onSave?: () => void; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-xl bg-gallery/70 px-3 py-1.5 text-sm">
      <FileText className="h-4 w-4 shrink-0 text-obsidian/40" />
      <button onClick={onView} className="min-w-0 flex-1 truncate text-left font-medium hover:text-crimson" title={f.name}>{f.name}</button>
      <span className="hidden text-xs text-obsidian/45 sm:inline">{bytes(f.size)}</span>
      {f.status === 'in_drive'
        ? <Badge tone="green"><HardDrive className="h-3 w-3" />In Drive</Badge>
        : <Badge tone="gray"><Lock className="h-3 w-3" />Held</Badge>}
      <button onClick={onView} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-white" aria-label={`View ${f.name}`}><Eye className="h-4 w-4" /></button>
      {onSave && f.status === 'staged' && <button onClick={onSave} className="hidden h-9 w-9 items-center justify-center rounded-lg hover:bg-white sm:flex" aria-label={`Download ${f.name}`}><Download className="h-4 w-4" /></button>}
      {onRemove && <button onClick={onRemove} className="flex h-9 w-9 items-center justify-center rounded-lg text-obsidian/50 hover:bg-white hover:text-crimson" aria-label={`Remove ${f.name}`}><Trash2 className="h-4 w-4" /></button>}
    </div>
  );
}

function minutesLabel(m: number) {
  const h = Math.floor(m / 60);
  return h ? `${h} h ${m % 60} min` : `${m} min`;
}

// ───────────────────────────── employee ─────────────────────────────

interface Draft { key: string; id?: string; project: string; taskId: string; description: string; status?: WRItem['status']; feedback?: string; files: WRFile[]; pending: File[] }
const newKey = () => Math.random().toString(36).slice(2);
const blank = (): Draft => ({ key: newKey(), project: '', taskId: '', description: '', files: [], pending: [] });

function EmployeeView() {
  const [tab, setTab] = useState<'today' | 'history'>('today');
  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Daily Work Report" subtitle="Due every day at 5:00 PM, Monday to Saturday." />
      <div className="mb-5"><Tabs value={tab} onChange={setTab} items={[{ value: 'today', label: 'Today' }, { value: 'history', label: 'My reports' }]} /></div>
      {tab === 'today' ? <TodayForm /> : <History />}
    </>
  );
}

function TodayForm() {
  const toast = useToast();
  const viewer = useViewer();
  const data = useAsync(() => api<any>('/work-reports/today'), []);
  const d = data.data;
  const [loadedAt, setLoadedAt] = useState(Date.now());
  useEffect(() => { if (d) setLoadedAt(Date.now()); }, [d]);
  const [summary, setSummary] = useState('');
  const [hours, setHours] = useState('');
  const [blockers, setBlockers] = useState('');
  const [tomorrow, setTomorrow] = useState('');
  const [items, setItems] = useState<Draft[]>([blank()]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);

  // Load the saved report into the form.
  useEffect(() => {
    const r: Report | null = d?.report ?? null;
    if (!r) return;
    setSummary(r.summary); setHours(r.hours == null ? '' : String(r.hours)); setBlockers(r.blockers); setTomorrow(r.tomorrow);
    setItems(r.items.length ? r.items.map((i) => ({ key: i.id, id: i.id, project: i.project, taskId: i.taskId ?? '', description: i.description, status: i.status, feedback: i.feedback, files: i.files, pending: [] })) : [blank()]);
  }, [d?.report]);

  if (data.error) return <ErrorNote error={data.error} onRetry={data.reload} />;
  if (!d) return <Spinner />;
  if (!d.isWorkday) return <Card><Empty icon={<CheckCircle2 className="h-5 w-5" />} title="It’s Sunday — no work report today" message="Reports are due Monday to Saturday at 5:00 PM." /></Card>;

  const report: Report | null = d.report;
  const minsLeft = Math.max(0, d.minutesLeft - Math.floor((now - loadedAt) / 60000));
  const late = d.pastDeadline || minsLeft === 0;
  const maxBytes: number = d.limits.maxFileBytes;
  const set = (key: string, patch: Partial<Draft>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  const addFiles = (key: string, list: FileList | null) => {
    if (!list) return;
    const ok: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > maxBytes) toast.error(`${f.name} is too large`, `Max ${Math.round(maxBytes / 1_000_000)} MB per file. Share bigger files as a link in the text.`);
      else ok.push(f);
    }
    setItems((xs) => xs.map((x) => (x.key === key ? { ...x, pending: [...x.pending, ...ok].slice(0, d.limits.maxFilesPerItem - x.files.length) } : x)));
  };

  const removeSaved = async (key: string, f: WRFile) => {
    if (!confirm(`Remove ${f.name}?`)) return;
    try { await api(`/work-reports/files/${f.id}`, { method: 'DELETE' }); setItems((xs) => xs.map((x) => (x.key === key ? { ...x, files: x.files.filter((y) => y.id !== f.id) } : x))); }
    catch (e) { toast.fromError(e); }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { summary, hours: hours === '' ? null : Number(hours), blockers, tomorrow,
        items: items.map((i) => ({ id: i.id, project: i.project.trim(), taskId: i.taskId || null, description: i.description })) };
      const r = await api<{ report: Report; itemIds: string[] }>('/work-reports/today', { method: 'PUT', body });
      // Upload new files to the saved items (they stay in Prosmack until approved).
      const uploads = items.flatMap((it, idx) => it.pending.map((f) => ({ itemId: r.itemIds[idx], f })));
      let failed = 0;
      for (const [n, u] of uploads.entries()) {
        try { await uploadReportFile(u.itemId, u.f, (p) => setProgress(`Uploading ${n + 1}/${uploads.length} · ${u.f.name} · ${p}%`)); }
        catch (err) { failed++; toast.fromError(err, `Couldn’t upload ${u.f.name}`); }
      }
      setProgress(null);
      toast.success(report ? 'Report updated' : 'Report submitted', failed ? `${failed} file(s) failed — try adding them again.` : late ? 'Marked as late (after 5:00 PM).' : 'Your admin has been notified.');
      data.reload();
    } catch (err) { toast.fromError(err); } finally { setBusy(false); setProgress(null); }
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className={cx('flex flex-wrap items-center gap-3 rounded-2xl p-4', report ? 'bg-emerald-50 text-emerald-900' : late ? 'bg-crimson-50 text-crimson' : 'bg-white ring-1 ring-black/[.06]')}>
        {report ? <CheckCircle2 className="h-5 w-5" /> : late ? <AlertTriangle className="h-5 w-5" /> : <Clock className="h-5 w-5 text-crimson" />}
        <p className="flex-1 text-sm font-medium">
          {report ? <>Submitted {fmtDateTime(report.submittedAt)}{report.late && ' · late'}. You can still edit items that aren’t approved yet.</>
            : late ? 'It’s past 5:00 PM — submit now (it will be marked late).'
            : <>{fmtDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })} · due at 5:00 PM · <b>{minutesLabel(minsLeft)} left</b></>}
        </p>
      </div>

      <Card>
        <CardHeader title="Today’s summary" subtitle="What you achieved today, in a few lines" />
        <div className="grid gap-4 p-5 sm:grid-cols-[1fr_160px]">
          <Field label="Summary"><Textarea required minLength={5} maxLength={4000} rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="e.g. Finished the homepage design, reviewed the logo variants with the client…" /></Field>
          <Field label="Hours worked"><Input type="number" inputMode="decimal" min={0} max={24} step={0.5} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="8" /></Field>
          <div className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
          <Field label="Blockers (optional)"><Textarea rows={2} maxLength={2000} value={blockers} onChange={(e) => setBlockers(e.target.value)} placeholder="Anything stopping you?" /></Field>
          <Field label="Plan for tomorrow (optional)"><Textarea rows={2} maxLength={2000} value={tomorrow} onChange={(e) => setTomorrow(e.target.value)} /></Field>
          </div>
        </div>
      </Card>

      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl font-bold">Work by project</h2>
            <p className="text-sm text-obsidian/55">Files are held privately in Prosmack and saved to Google Drive only after your admin approves that project.</p>
          </div>
        </div>
        <datalist id="wr-projects">{(d.projects as string[]).map((p) => <option key={p} value={p} />)}</datalist>
        {items.map((it, idx) => {
          const locked = it.status === 'approved';
          return (
            <Card key={it.key} className={cx(it.status === 'rejected' && 'ring-2 ring-crimson/40')}>
              <div className="flex flex-wrap items-center gap-2 border-b border-black/[.06] px-5 py-3">
                <span className="text-xs font-bold uppercase tracking-wider text-obsidian/45">Project {idx + 1}</span>
                {it.status && <Badge tone={ITEM_TONE[it.status]}>{ITEM_LABEL[it.status]}</Badge>}
                {!locked && items.length > 1 && (
                  <button type="button" onClick={() => setItems((xs) => xs.filter((x) => x.key !== it.key))} className="ml-auto flex h-9 items-center gap-1 rounded-lg px-2 text-sm text-obsidian/50 hover:bg-gallery hover:text-crimson"><X className="h-4 w-4" />Remove</button>
                )}
              </div>
              {it.status === 'rejected' && it.feedback && <p className="mx-5 mt-4 rounded-xl bg-crimson-50 p-3 text-sm text-crimson"><b>Admin feedback:</b> {it.feedback} — edit and submit again.</p>}
              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <Field label="Project"><Input list="wr-projects" required maxLength={120} disabled={locked} value={it.project} onChange={(e) => set(it.key, { project: e.target.value })} placeholder="e.g. Website revamp" /></Field>
                <Field label="Linked task (optional)">
                  <select className="h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm disabled:bg-gallery" disabled={locked} value={it.taskId} onChange={(e) => {
                    const t = (d.tasks as any[]).find((x) => x.id === e.target.value);
                    set(it.key, { taskId: e.target.value, ...(t?.project && !it.project ? { project: t.project } : {}) });
                  }}>
                    <option value="">— None —</option>
                    {(d.tasks as any[]).map((t) => <option key={t.id} value={t.id}>{t.title}{t.project ? ` · ${t.project}` : ''}</option>)}
                  </select>
                </Field>
                <Field label="What you did" className="sm:col-span-2"><Textarea required minLength={3} maxLength={4000} rows={3} disabled={locked} value={it.description} onChange={(e) => set(it.key, { description: e.target.value })} /></Field>
                <div className="space-y-2 sm:col-span-2">
                  {it.files.map((f) => <FileRow key={f.id} f={f} onView={() => viewer.open(f)} onSave={() => viewer.save(f)} onRemove={!locked && f.status === 'staged' ? () => removeSaved(it.key, f) : undefined} />)}
                  {it.pending.map((f, i) => (
                    <div key={i} className="flex items-center gap-2 rounded-xl border border-dashed border-black/15 px-3 py-1.5 text-sm">
                      <Paperclip className="h-4 w-4 text-obsidian/40" /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                      <span className="text-xs text-obsidian/45">{bytes(f.size)} · uploads on submit</span>
                      <button type="button" onClick={() => set(it.key, { pending: it.pending.filter((_, j) => j !== i) })} className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-gallery" aria-label={`Remove ${f.name}`}><X className="h-4 w-4" /></button>
                    </div>
                  ))}
                  {!locked && it.files.length + it.pending.length < d.limits.maxFilesPerItem && (
                    <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-black/20 px-3 text-sm font-semibold text-obsidian/60 hover:border-crimson hover:text-crimson">
                      <Paperclip className="h-4 w-4" />Attach files <span className="font-normal text-obsidian/40">(max {Math.round(maxBytes / 1_000_000)} MB each)</span>
                      <input type="file" multiple className="sr-only" onChange={(e) => { addFiles(it.key, e.target.files); e.target.value = ''; }} />
                    </label>
                  )}
                </div>
              </div>
            </Card>
          );
        })}
        {items.length < d.limits.maxItems && (
          <Button type="button" variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setItems((xs) => [...xs, blank()])}>Add another project</Button>
        )}
      </div>

      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl bg-obsidian p-3 pl-4 text-white shadow-lg">
        <p className="min-w-0 flex-1 truncate text-sm text-white/70">{progress ?? (report ? 'Changes to approved projects are locked.' : 'Submit before 5:00 PM.')}</p>
        <Button type="submit" loading={busy} icon={<Send className="h-4 w-4" />}>{report ? 'Update report' : 'Submit report'}</Button>
      </div>
      <DocViewer file={viewer.file} onClose={viewer.close} />
    </form>
  );
}

function History() {
  const viewer = useViewer();
  const [month, setMonth] = useState(ymd().slice(0, 7));
  const data = useAsync(() => api<{ reports: Report[] }>(`/work-reports/mine?month=${month}`), [month]);
  const shift = (n: number) => { const [y, m] = month.split('-').map(Number); const dt = new Date(y, m - 1 + n, 1); setMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`); };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button onClick={() => shift(-1)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
        <p className="min-w-[150px] text-center font-semibold">{new Date(month + '-01T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
        <button onClick={() => shift(1)} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
      </div>
      {data.error ? <ErrorNote error={data.error} onRetry={data.reload} /> : !data.data ? <Spinner /> : !data.data.reports.length ? <Card><Empty title="No reports this month" /></Card> : data.data.reports.map((r) => (
        <Card key={r.id}>
          <CardHeader title={fmtDate(r.reportDate, { weekday: 'short', day: 'numeric', month: 'short' })} subtitle={`${r.hours ?? '—'} h · submitted ${fmtDateTime(r.submittedAt)}`}
            action={r.late ? <Badge tone="red">Late</Badge> : <Badge tone="green">On time</Badge>} />
          <div className="space-y-3 p-5">
            <p className="whitespace-pre-wrap text-sm text-obsidian/75">{r.summary}</p>
            {r.items.map((i) => (
              <div key={i.id} className="rounded-xl ring-1 ring-black/[.06] p-3">
                <div className="flex flex-wrap items-center gap-2"><p className="font-semibold">{i.project}</p><Badge tone={ITEM_TONE[i.status]}>{ITEM_LABEL[i.status]}</Badge></div>
                <p className="mt-1 whitespace-pre-wrap text-sm text-obsidian/70">{i.description}</p>
                {i.feedback && <p className="mt-2 text-xs text-obsidian/60"><b>Feedback:</b> {i.feedback}</p>}
                {!!i.files.length && <div className="mt-2 space-y-1.5">{i.files.map((f) => <FileRow key={f.id} f={f} onView={() => viewer.open(f)} onSave={() => viewer.save(f)} />)}</div>}
              </div>
            ))}
          </div>
        </Card>
      ))}
      <DocViewer file={viewer.file} onClose={viewer.close} />
    </div>
  );
}

// ───────────────────────────── reviewer ─────────────────────────────

function ReviewerView() {
  const toast = useToast();
  const viewer = useViewer();
  const driveOn = useDriveConnected();
  const [params, setParams] = useSearchParams();
  const today = ymd();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date')! : today;
  const setDate = (v: string) => setParams((p) => { p.set('date', v); return p; }, { replace: true });
  const [filter, setFilter] = useState<'all' | 'submitted' | 'missing' | 'pending'>('all');
  const data = useAsync(() => api<any>(`/work-reports?date=${date}`), [date]);
  const d = data.data;
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  const rows = useMemo(() => (d?.rows ?? []).filter((r: any) =>
    filter === 'all' ? true : filter === 'missing' ? r.state === 'missing' : filter === 'submitted' ? r.state !== 'missing'
      : r.report?.items.some((i: WRItem) => i.status === 'pending')), [d, filter]);
  const counts = useMemo(() => ({
    submitted: (d?.rows ?? []).filter((r: any) => r.state !== 'missing').length,
    late: (d?.rows ?? []).filter((r: any) => r.state === 'late').length,
    missing: (d?.rows ?? []).filter((r: any) => r.state === 'missing').length,
  }), [d]);

  /** Upload an approved item's held files into Drive: <Root>/<Employee>/<DD-MM-YYYY>/<Project>/<file>. */
  const moveToDrive = async (employee: { name: string; driveFolderId: string | null }, item: { id: string; project: string }, reportDate: string, files: WRFile[]) => {
    const staged = files.filter((f) => f.status === 'staged');
    if (!staged.length) return 0;
    let moved = 0;
    for (const [n, f] of staged.entries()) {
      setMoving(`${item.id}:${n + 1}/${staged.length} ${f.name}`);
      const blob = await fetchStagedBlob(f.id);
      const up = await uploadTaskFile(new File([blob], f.name, { type: f.mimeType }), {
        employeeName: employee.name, employeeFolderId: employee.driveFolderId, projectName: item.project, date: ddmmyyyy(reportDate),
      });
      await api(`/work-reports/files/${f.id}/moved`, { body: { driveFileId: up.id, driveLink: up.webViewLink ?? '', drivePath: up.path } });
      moved++;
    }
    return moved;
  };

  const approve = async (row: any, item: WRItem) => {
    const staged = item.files.filter((f) => f.status === 'staged').length;
    if (staged && driveConfigured() && !driveOn) { toast.error('Connect Google Drive first', 'Approved files are saved to Drive from your browser.'); return; }
    setBusyItem(item.id);
    try {
      await api(`/work-reports/items/${item.id}/review`, { body: { action: 'approve' } });
      if (staged && driveConfigured()) {
        const n = await moveToDrive(row.employee, item, row.report.reportDate, item.files);
        toast.success('Approved', `${n} file${n === 1 ? '' : 's'} saved to Google Drive.`);
      } else toast.success('Approved', staged ? 'Files stay held until Google Drive is configured.' : undefined);
    } catch (e) { toast.fromError(e, 'Approved, but some files did not reach Drive — use “Move to Drive” to retry'); }
    finally { setBusyItem(null); setMoving(null); data.reload(); }
  };

  const retryMove = async (row: any, item: WRItem) => {
    if (!driveOn) { toast.error('Connect Google Drive first'); return; }
    setBusyItem(item.id);
    try { const n = await moveToDrive(row.employee, item, row.report.reportDate, item.files); toast.success(`${n} file${n === 1 ? '' : 's'} saved to Google Drive`); }
    catch (e) { toast.fromError(e); } finally { setBusyItem(null); setMoving(null); data.reload(); }
  };

  const reject = async (item: WRItem) => {
    setBusyItem(item.id);
    try { await api(`/work-reports/items/${item.id}/review`, { body: { action: 'reject', feedback } }); toast.success('Changes requested'); setRejecting(null); setFeedback(''); data.reload(); }
    catch (e) { toast.fromError(e); } finally { setBusyItem(null); }
  };

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Daily Work Reports" subtitle="Due 5:00 PM, Monday–Saturday. Approve each project to save its files to Google Drive." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button onClick={() => setDate(addDays(date, -1))} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10" aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></button>
        <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} className="h-11 rounded-xl bg-white px-3 text-sm font-semibold ring-1 ring-black/10" aria-label="Report date" />
        <button onClick={() => setDate(addDays(date, 1))} disabled={date >= today} className="flex h-11 w-11 items-center justify-center rounded-xl bg-white ring-1 ring-black/10 disabled:opacity-40" aria-label="Next day"><ChevronRight className="h-4 w-4" /></button>
        {date !== today && <Button variant="ghost" size="sm" onClick={() => setDate(today)}>Today</Button>}
        <div className="ml-auto"><DriveConnectButton compact /></div>
      </div>
      <InAppBrowserWarning />

      {data.error ? <ErrorNote error={data.error} onRetry={data.reload} /> : !d ? <Spinner /> : (
        <div className="space-y-4">
          {d.pendingDates.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-obsidian/55">Waiting for approval:</span>
              {d.pendingDates.map((p: any) => (
                <button key={p.date} onClick={() => { setDate(p.date); setFilter('pending'); }} className={cx('min-h-[36px] rounded-full px-3 font-semibold ring-1', p.date === date ? 'bg-obsidian text-white ring-obsidian' : 'bg-white ring-black/10 hover:ring-crimson')}>
                  {fmtDate(p.date)} · {p.items}
                </button>
              ))}
            </div>
          )}
          {!d.isWorkday ? <Card><Empty title="Sunday — no reports are due" /></Card> : (
            <>
              <div className="grid grid-cols-3 gap-3">
                {[['Submitted', counts.submitted, 'text-emerald-700'], ['Late', counts.late, 'text-amber-700'], ['Missing', counts.missing, 'text-crimson']].map(([l, v, c]) => (
                  <Card key={l as string} className="p-4"><p className="text-xs font-semibold uppercase tracking-wider text-obsidian/50">{l}</p><p className={cx('mt-1 font-serif text-3xl font-bold', c as string)}>{v as number}</p></Card>
                ))}
              </div>
              <Tabs value={filter} onChange={setFilter} items={[
                { value: 'all', label: `All ${d.rows.length}` }, { value: 'pending', label: 'Needs review' },
                { value: 'submitted', label: `Submitted ${counts.submitted}` }, { value: 'missing', label: `Missing ${counts.missing}` },
              ]} />
            </>
          )}
          {d.isWorkday && !rows.length && <Card><Empty title="Nothing here" /></Card>}
          {rows.map((row: any) => (
            <Card key={row.employee.id}>
              <div className="flex flex-wrap items-center gap-3 px-5 py-4">
                <Avatar name={row.employee.name} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{row.employee.name}</p>
                  <p className="text-xs text-obsidian/50">{[row.employee.designation, row.employee.department].filter(Boolean).join(' · ') || '—'}</p>
                </div>
                {row.state === 'missing' ? <Badge tone="red">Not submitted</Badge> : <>
                  <Badge tone={row.state === 'late' ? 'amber' : 'green'}>{row.state === 'late' ? 'Late' : 'On time'} · {fmtDateTime(row.report.submittedAt)}</Badge>
                  {row.report.hours != null && <Badge>{row.report.hours} h</Badge>}
                </>}
              </div>
              {row.report && (
                <div className="space-y-4 border-t border-black/[.06] p-5">
                  <p className="whitespace-pre-wrap text-sm text-obsidian/80">{row.report.summary}</p>
                  {(row.report.blockers || row.report.tomorrow) && (
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                      {row.report.blockers && <p className="rounded-xl bg-amber-50 p-3 text-amber-900"><b>Blockers:</b> {row.report.blockers}</p>}
                      {row.report.tomorrow && <p className="rounded-xl bg-gallery p-3"><b>Tomorrow:</b> {row.report.tomorrow}</p>}
                    </div>
                  )}
                  {row.report.items.map((item: WRItem) => {
                    const staged = item.files.filter((f) => f.status === 'staged').length;
                    const busy = busyItem === item.id;
                    return (
                      <div key={item.id} className="rounded-2xl p-4 ring-1 ring-black/[.08]">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{item.project}</p>
                          <Badge tone={ITEM_TONE[item.status]}>{ITEM_LABEL[item.status]}</Badge>
                          {item.reviewerName && item.status !== 'pending' && <span className="text-xs text-obsidian/45">by {item.reviewerName}</span>}
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm text-obsidian/75">{item.description}</p>
                        {item.feedback && <p className="mt-2 text-xs text-obsidian/60"><b>Feedback:</b> {item.feedback}</p>}
                        {!!item.files.length && <div className="mt-3 space-y-1.5">{item.files.map((f) => <FileRow key={f.id} f={f} onView={() => viewer.open(f)} onSave={() => viewer.save(f)} />)}</div>}
                        {busy && moving?.startsWith(item.id) && <p className="mt-2 flex items-center gap-2 text-xs text-obsidian/60"><CloudUpload className="h-3.5 w-3.5 animate-pulse text-crimson" />Saving to Drive {moving.split(':')[1]}</p>}
                        <div className="mt-3 flex flex-wrap gap-2">
                          {item.status !== 'approved' && (
                            <Button size="sm" loading={busy} icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => approve(row, item)}>
                              {staged && driveConfigured() ? `Approve & save ${staged} file${staged === 1 ? '' : 's'} to Drive` : 'Approve'}
                            </Button>
                          )}
                          {item.status === 'pending' && rejecting !== item.id && <Button size="sm" variant="outline" icon={<RotateCcw className="h-4 w-4" />} onClick={() => { setRejecting(item.id); setFeedback(''); }}>Request changes</Button>}
                          {item.status === 'approved' && staged > 0 && driveConfigured() && <Button size="sm" variant="outline" loading={busy} icon={<CloudUpload className="h-4 w-4" />} onClick={() => retryMove(row, item)}>Move {staged} held file{staged === 1 ? '' : 's'} to Drive</Button>}
                        </div>
                        {rejecting === item.id && (
                          <div className="mt-3 space-y-2">
                            <Textarea rows={2} autoFocus value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="What should the employee change?" />
                            <div className="flex gap-2">
                              <Button size="sm" variant="danger" loading={busy} disabled={feedback.trim().length < 3} onClick={() => reject(item)}>Send back</Button>
                              <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancel</Button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      <DocViewer file={viewer.file} onClose={viewer.close} />
    </>
  );
}
