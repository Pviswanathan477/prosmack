import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, ClipboardList, Eye, FileUp, Paperclip, Pencil, Plus, RotateCcw, Send, Sparkles, Trash2, Users, Wand2, X } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { bytes, cx, fmtDate, fmtDateTime } from '../lib/format';
import { driveConfigured, uploadTaskFile } from '../lib/drive';
import { Avatar, Badge, Button, Card, Drawer, Empty, ErrorNote, Field, Input, Modal, PageHeader, Progress, Select, Spinner, StatusBadge, Tabs, Textarea } from '../components/ui';
import { DocViewer, type ViewerFile } from '../components/DocViewer';
import { DriveConnectButton, InAppBrowserWarning, useDriveConnected } from '../components/DriveConnect';
import { MAX_ACTIVE_PROJECTS, type Task, type TaskFile } from '../../shared/types';

type Filter = 'active' | 'submitted' | 'correction' | 'approved' | 'trashed' | '';
const PRIORITY_TONE = { low: 'gray', medium: 'blue', high: 'amber', urgent: 'red' } as const;

interface DirUser { id: string; name: string; department: string; designation: string; activeTasks: number; driveFolderId: string | null }

export default function Tasks() {
  const user = useUser();
  const { can } = useAuth();
  const mgr = user.role !== 'employee';
  const [params, setParams] = useSearchParams();
  const filter = (params.get('status') ?? 'active') as Filter;
  const [assignee, setAssignee] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [splitting, setSplitting] = useState(false);

  const list = useAsync(() => api<{ tasks: Task[] }>(`/tasks?${new URLSearchParams({ ...(filter ? { status: filter } : {}), ...(assignee ? { assigneeId: assignee } : {}) })}`), [filter, assignee]);
  const dir = useAsync(() => (mgr ? api<{ users: DirUser[] }>('/directory') : Promise.resolve({ users: [] as DirUser[] })), [mgr]);
  const reload = () => { void list.reload(); void dir.reload(); };

  return (
    <>
      <PageHeader eyebrow="Office CRM" title={mgr ? 'Tasks & Review' : 'My Tasks'}
        subtitle={mgr ? `Assign, track and review work. Max ${MAX_ACTIVE_PROJECTS} active projects per employee.` : 'Update progress, add notes and submit for review.'}
        actions={mgr && can({ admin: 'tasks' }) ? (<>
          {can({ admin: 'aiProjectSplit' }) && <Button variant="dark" icon={<Sparkles className="h-4 w-4 text-crimson" />} onClick={() => setSplitting(true)}>AI Project Split</Button>}
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setCreating(true)}>New task</Button>
        </>) : undefined} />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={filter} onChange={(v) => setParams(v === 'active' ? {} : { status: v })} items={[
          { value: 'active', label: 'Active' }, { value: 'submitted', label: 'Submitted' }, { value: 'correction', label: 'Corrections' },
          { value: 'approved', label: 'Approved' }, ...(mgr ? [{ value: 'trashed' as Filter, label: 'Trash' }] : []), { value: '' as Filter, label: 'All' },
        ]} />
        {mgr && (
          <Select value={assignee} onChange={(e) => setAssignee(e.target.value)} className="sm:w-60">
            <option value="">All employees</option>
            {dir.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.activeTasks}/{MAX_ACTIVE_PROJECTS})</option>)}
          </Select>
        )}
      </div>

      {list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data?.tasks.length ? (
        <Card><Empty icon={<ClipboardList className="h-5 w-5" />} title="No tasks here" message={mgr ? 'Create a task or use AI Project Split to plan a whole project.' : 'Tasks assigned to you will appear here.'} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.data.tasks.map((t) => (
            <button key={t.id} onClick={() => setSelected(t.id)} className="text-left">
              <Card className="h-full p-4 transition hover:-translate-y-0.5 hover:shadow-lg">
                <div className="flex items-start justify-between gap-2">
                  <StatusBadge status={t.status} />
                  <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                </div>
                <p className="mt-3 line-clamp-2 font-semibold">{t.title}</p>
                <p className="mt-0.5 truncate text-xs text-obsidian/50">{t.project || 'General'}{t.dueDate ? ` · due ${fmtDate(t.dueDate)}` : ''}</p>
                <div className="mt-4 flex items-center gap-2"><Progress value={t.progress} /><span className="w-9 text-right text-xs font-semibold">{t.progress}%</span></div>
                <div className="mt-4 flex items-center justify-between">
                  {mgr ? <span className="flex items-center gap-2 text-xs text-obsidian/60"><Avatar name={t.assigneeName ?? '?'} size={24} />{t.assigneeName}</span> : <span className="text-xs text-obsidian/40">Updated {fmtDate(t.updatedAt)}</span>}
                  {t.files.length > 0 && <span className="flex items-center gap-1 text-xs text-obsidian/50"><Paperclip className="h-3.5 w-3.5" />{t.files.length}</span>}
                </div>
              </Card>
            </button>
          ))}
        </div>
      )}

      <TaskDrawer id={selected} onClose={() => setSelected(null)} onChanged={reload} dir={dir.data?.users ?? []} />
      {creating && <CreateTaskModal dir={dir.data?.users ?? []} onClose={() => setCreating(false)} onCreated={reload} />}
      {splitting && <ProjectSplitModal dir={dir.data?.users ?? []} onClose={() => setSplitting(false)} onCreated={reload} />}
    </>
  );
}

function CreateTaskModal({ dir, onClose, onCreated }: { dir: DirUser[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: '', description: '', project: '', priority: 'medium', dueDate: '', assigneeId: '' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async () => {
    setBusy(true);
    try {
      const all = f.assigneeId === '__all__';
      const r = await api<{ tasks: Task[]; skipped: { name: string; reason: string }[] }>('/tasks', { body: { ...f, assigneeId: all ? undefined : f.assigneeId, assignAll: all } });
      toast.success(`${r.tasks.length} task${r.tasks.length === 1 ? '' : 's'} assigned`, r.skipped.length ? `Skipped: ${r.skipped.map((s) => s.name).join(', ')} (at capacity)` : undefined);
      onCreated(); onClose();
    } catch (e) { toast.fromError(e, 'Could not create task'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="New task" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={submit} disabled={!f.title || !f.assigneeId}>Assign task</Button></>}>
      <div className="space-y-4">
        <Field label="Title"><Input value={f.title} onChange={set('title')} placeholder="e.g. Design homepage hero" /></Field>
        <Field label="Description"><Textarea value={f.description} onChange={set('description')} rows={3} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project"><Input value={f.project} onChange={set('project')} placeholder="Project name" /></Field>
          <Field label="Due date"><Input type="date" value={f.dueDate} onChange={set('dueDate')} /></Field>
          <Field label="Priority"><Select value={f.priority} onChange={set('priority')}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
          <Field label="Assign to">
            <Select value={f.assigneeId} onChange={set('assigneeId')}>
              <option value="">Select…</option>
              <option value="__all__">★ All active employees</option>
              {dir.map((u) => <option key={u.id} value={u.id} disabled={u.activeTasks >= MAX_ACTIVE_PROJECTS}>{u.name} — {u.activeTasks}/{MAX_ACTIVE_PROJECTS}{u.activeTasks >= MAX_ACTIVE_PROJECTS ? ' (full)' : ''}</option>)}
            </Select>
          </Field>
        </div>
      </div>
    </Modal>
  );
}

interface SplitRow { title: string; description: string; priority: string; assigneeId: string | null; assigneeName: string; rationale: string }

function ProjectSplitModal({ dir, onClose, onCreated }: { dir: DirUser[]; onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [project, setProject] = useState('');
  const [brief, setBrief] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [pick, setPick] = useState<string[]>([]);
  const [rows, setRows] = useState<SplitRow[] | null>(null);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);

  const plan = async () => {
    setBusy(true);
    try {
      const r = await api<{ tasks: SplitRow[]; ai: boolean }>('/ai/project-split', { body: { project, brief, employeeIds: pick.length ? pick : undefined } });
      setRows(r.tasks); setAi(r.ai);
    } catch (e) { toast.fromError(e, 'Split failed'); } finally { setBusy(false); }
  };
  const confirm = async () => {
    const tasks = rows!.filter((r) => r.assigneeId).map((r) => ({ ...r, dueDate: dueDate || undefined }));
    if (!tasks.length) return toast.error('Assign at least one subtask');
    setBusy(true);
    try {
      const r = await api<{ tasks: Task[]; skipped: { name: string; reason: string }[] }>('/tasks/bulk', { body: { project, tasks } });
      toast.success(`${r.tasks.length} subtasks assigned`, r.skipped.length ? `${r.skipped.length} skipped (capacity)` : undefined);
      onCreated(); onClose();
    } catch (e) { toast.fromError(e, 'Could not create tasks'); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} wide title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-crimson" /> AI Project Split</span>}
      footer={rows ? <><Button variant="ghost" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setRows(null)}>Back</Button><Button loading={busy} icon={<Check className="h-4 w-4" />} onClick={confirm}>Assign {rows.filter((r) => r.assigneeId).length} subtasks</Button></>
        : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={project.length < 2 || brief.length < 15} icon={<Wand2 className="h-4 w-4" />} onClick={plan}>Split project</Button></>}>
      {!rows ? (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project name"><Input value={project} onChange={(e) => setProject(e.target.value)} placeholder="e.g. Website revamp" /></Field>
            <Field label="Due date (optional)"><Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          </div>
          <Field label="Project brief" hint="Describe the goal, deliverables and constraints. AI splits it into subtasks and matches each to employees by department & designation.">
            <Textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={6} placeholder="We need to launch a redesigned website by month end: new landing page design, React frontend, SEO blog posts, and QA on mobile…" />
          </Field>
          <Field label="Limit to employees (optional)">
            <div className="flex flex-wrap gap-2">
              {dir.map((u) => {
                const on = pick.includes(u.id); const full = u.activeTasks >= MAX_ACTIVE_PROJECTS;
                return (
                  <button key={u.id} type="button" disabled={full} onClick={() => setPick(on ? pick.filter((x) => x !== u.id) : [...pick, u.id])}
                    className={cx('min-h-[40px] rounded-full px-3 text-sm font-medium ring-1 transition disabled:opacity-40', on ? 'bg-obsidian text-white ring-obsidian' : 'bg-white ring-black/10')}>
                    {u.name} <span className="opacity-60">· {u.department || '—'} · {u.activeTasks}/{MAX_ACTIVE_PROJECTS}</span>
                  </button>
                );
              })}
            </div>
          </Field>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-obsidian/60">{ai ? 'AI proposal' : 'Rule-based proposal (AI not configured)'} — edit titles or reassign before confirming.</p>
          {rows.map((r, i) => (
            <Card key={i} className="p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1 space-y-2">
                  <Input value={r.title} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))} />
                  <p className="text-xs text-obsidian/55">{r.description}</p>
                  {r.rationale && <p className="text-xs italic text-obsidian/40">Why: {r.rationale}</p>}
                </div>
                <div className="flex gap-2 sm:w-72">
                  <Select value={r.assigneeId ?? ''} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, assigneeId: e.target.value || null } : x)))}>
                    <option value="">Unassigned (skip)</option>
                    {dir.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </Select>
                  <button className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-obsidian/40 hover:bg-crimson-50 hover:text-crimson" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove"><X className="h-4 w-4" /></button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </Modal>
  );
}

function TaskDrawer({ id, onClose, onChanged, dir }: { id: string | null; onClose: () => void; onChanged: () => void; dir: DirUser[] }) {
  const user = useUser();
  const { can } = useAuth();
  const toast = useToast();
  const mgr = user.role !== 'employee';
  const data = useAsync(() => (id ? api<{ task: Task; events: any[] }>(`/tasks/${id}`) : Promise.resolve(null)), [id]);
  const t = data.data?.task;
  const [progress, setProgress] = useState<number | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(false);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const [upload, setUpload] = useState<{ name: string; pct: number } | null>(null);
  const driveOn = useDriveConnected();

  const p = progress ?? t?.progress ?? 0;
  const n = notes ?? t?.employeeNotes ?? '';
  const editable = !!t && !mgr && ['assigned', 'in_progress', 'correction'].includes(t.status);

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await fn(); toast.success(msg); setProgress(null); setNotes(null); setFeedback(''); await data.reload(); onChanged(); }
    catch (e) { toast.fromError(e); } finally { setBusy(''); }
  };
  const close = () => { setProgress(null); setNotes(null); setFeedback(''); setEditing(false); onClose(); };

  const onFiles = async (files: FileList | null) => {
    if (!files?.length || !t) return;
    const emp = mgr ? dir.find((d) => d.id === t.assigneeId) : null;
    for (const file of Array.from(files)) {
      setUpload({ name: file.name, pct: 0 });
      try {
        const item = await uploadTaskFile(file, {
          employeeName: t.assigneeName ?? user.name,
          employeeFolderId: mgr ? emp?.driveFolderId : user.driveFolderId,
          projectName: t.project || t.title,
          onProgress: (pct) => setUpload({ name: file.name, pct }),
        });
        const f: TaskFile = { id: item.id, name: item.name, mimeType: item.mimeType, size: item.size ? Number(item.size) : file.size, webViewLink: item.webViewLink, path: item.path };
        await api(`/tasks/${t.id}/files`, { body: { file: f } });
        toast.success('Uploaded to Drive', item.path);
      } catch (e) { toast.fromError(e, `Upload failed: ${file.name}`); }
    }
    setUpload(null);
    await data.reload(); onChanged();
  };

  return (
    <Drawer open={!!id} onClose={close} width="sm:max-w-xl" title={t ? <div className="flex items-center gap-2"><StatusBadge status={t.status} /><span className="truncate text-sm font-semibold">{t.project || 'General'}</span></div> : null}>
      {!t ? <Spinner /> : editing ? <EditTask task={t} dir={dir} onDone={async () => { setEditing(false); await data.reload(); onChanged(); }} /> : (
        <div className="space-y-6 p-5">
          <div>
            <h2 className="font-serif text-2xl font-bold leading-snug">{t.title}</h2>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-obsidian/55">
              <span>Assignee: <b className="text-obsidian">{t.assigneeName}</b></span>
              <span>Priority: <b className="capitalize text-obsidian">{t.priority}</b></span>
              {t.dueDate && <span>Due: <b className="text-obsidian">{fmtDate(t.dueDate, { day: 'numeric', month: 'short', year: 'numeric' })}</b></span>}
              <span>By {t.createdByName ?? '—'} · {fmtDate(t.createdAt)}</span>
            </div>
            {t.description && <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-obsidian/80">{t.description}</p>}
          </div>

          {t.feedback && (
            <div className={cx('rounded-2xl p-4 text-sm', t.status === 'correction' ? 'bg-crimson-50 text-crimson' : 'bg-gallery')}>
              <p className="text-[11px] font-bold uppercase tracking-wider">Reviewer feedback</p>
              <p className="mt-1 whitespace-pre-wrap">{t.feedback}</p>
            </div>
          )}

          <div className="rounded-2xl bg-gallery p-4">
            <div className="flex items-center justify-between"><p className="text-xs font-bold uppercase tracking-wider text-obsidian/50">Progress</p><p className="font-serif text-2xl font-bold">{p}%</p></div>
            {editable ? <input type="range" min={0} max={100} step={5} value={p} onChange={(e) => setProgress(Number(e.target.value))} className="mt-3 h-11 w-full" aria-label="Progress" /> : <Progress value={p} className="mt-3" />}
            <div className="mt-3">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-obsidian/50">Employee notes</p>
              {editable ? <Textarea value={n} onChange={(e) => setNotes(e.target.value)} rows={3} placeholder="What did you do, what's next, any blockers?" /> : <p className="whitespace-pre-wrap text-sm text-obsidian/70">{n || '—'}</p>}
            </div>
            {editable && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="outline" loading={busy === 'save'} onClick={() => run('save', () => api(`/tasks/${t.id}`, { method: 'PATCH', body: { progress: p, employeeNotes: n } }), 'Progress saved')}>Save progress</Button>
                <Button loading={busy === 'submit'} icon={<Send className="h-4 w-4" />} onClick={() => run('submit', () => api(`/tasks/${t.id}/submit`, { body: { employeeNotes: n } }), 'Submitted for review')}>Submit for review</Button>
              </div>
            )}
          </div>

          {/* Files */}
          {can({ admin: 'drive', employee: 'drive' }) && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-obsidian/50">Project files</p>
                <DriveConnectButton compact />
              </div>
              <InAppBrowserWarning />
              {!driveConfigured() && !t.files.length && <p className="text-sm text-obsidian/45">Google Drive isn't configured yet (VITE_GOOGLE_CLIENT_ID).</p>}
              {driveConfigured() && !driveOn && <p className="mb-2 text-xs text-obsidian/45">Sign in with Google to upload files for this task.</p>}
              <ul className="space-y-2">
                {t.files.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 rounded-xl border border-black/[.06] p-2.5">
                    <Paperclip className="h-4 w-4 shrink-0 text-obsidian/40" />
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{f.name}</p><p className="truncate text-[11px] text-obsidian/45">{bytes(f.size)} · {f.uploadedBy} · {fmtDateTime(f.uploadedAt)}</p></div>
                    <button className="flex h-10 w-10 items-center justify-center rounded-lg hover:bg-gallery" aria-label="View" onClick={() => setViewer({ name: f.name, mimeType: f.mimeType, driveId: f.id, webViewLink: f.webViewLink })}><Eye className="h-4 w-4" /></button>
                    {(mgr || editable) && <button className="flex h-10 w-10 items-center justify-center rounded-lg text-obsidian/40 hover:bg-crimson-50 hover:text-crimson" aria-label="Remove" onClick={() => run('rmfile', () => api(`/tasks/${t.id}/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }), 'File detached')}><X className="h-4 w-4" /></button>}
                  </li>
                ))}
              </ul>
              {upload && <div className="mt-2 rounded-xl bg-gallery p-3 text-xs"><p className="truncate">Uploading {upload.name}…</p><Progress value={upload.pct} className="mt-2" /></div>}
              {driveOn && t.status !== 'trashed' && t.status !== 'approved' && (
                <label className="mt-2 flex min-h-[52px] cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-black/10 text-sm font-semibold text-obsidian/60 hover:border-crimson hover:text-crimson">
                  <FileUp className="h-4 w-4" /> Upload to Drive
                  <input type="file" multiple className="hidden" onChange={(e) => { void onFiles(e.target.files); e.target.value = ''; }} />
                </label>
              )}
              {driveOn && <p className="mt-1.5 text-[11px] text-obsidian/40">Saved to: Prosmack Projects / {t.assigneeName} / DD-MM-YYYY / {t.project || t.title}</p>}
            </div>
          )}

          {/* Review */}
          {mgr && can({ admin: 'tasks' }) && (
            <div className="rounded-2xl border border-black/[.08] p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-obsidian/50">Admin review</p>
              {t.status === 'submitted' && (
                <>
                  <Textarea className="mt-3" rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Feedback (required for correction requests)" />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <Button loading={busy === 'approve'} icon={<Check className="h-4 w-4" />} className="!bg-emerald-600 hover:!bg-emerald-700" onClick={() => run('approve', () => api(`/tasks/${t.id}/review`, { body: { decision: 'approve', feedback } }), 'Task approved')}>Approve</Button>
                    <Button variant="outline" loading={busy === 'correction'} disabled={!feedback.trim()} icon={<RotateCcw className="h-4 w-4" />} onClick={() => run('correction', () => api(`/tasks/${t.id}/review`, { body: { decision: 'correction', feedback } }), 'Correction requested')}>Request correction</Button>
                  </div>
                </>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                {!['approved', 'trashed'].includes(t.status) && <Button size="sm" variant="ghost" icon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>Edit / reassign</Button>}
                {t.status !== 'trashed' && <Button size="sm" variant="ghost" loading={busy === 'trash'} icon={<Trash2 className="h-4 w-4" />} onClick={() => run('trash', () => api(`/tasks/${t.id}/review`, { body: { decision: 'trash', feedback } }), 'Moved to trash')}>Move to trash</Button>}
                <Button size="sm" variant="danger" loading={busy === 'delete'} icon={<Trash2 className="h-4 w-4" />} onClick={() => { if (confirm('Delete this task permanently?')) void run('delete', async () => { await api(`/tasks/${t.id}`, { method: 'DELETE' }); close(); }, 'Task deleted'); }}>Delete</Button>
              </div>
            </div>
          )}

          {/* Timeline */}
          <div>
            <p className="mb-3 text-xs font-bold uppercase tracking-wider text-obsidian/50">Activity</p>
            <ol className="space-y-3 border-l-2 border-black/[.06] pl-4">
              {data.data?.events.map((e) => (
                <li key={e.id} className="relative text-sm">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-obsidian ring-4 ring-white" />
                  <p><b>{e.actorName ?? 'System'}</b> <span className="text-obsidian/60">{String(e.action).replace('_', ' ')}</span>{e.note ? <span className="text-obsidian/60"> — {e.note}</span> : null}</p>
                  <p className="text-[11px] text-obsidian/40">{fmtDateTime(e.createdAt)}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
      <DocViewer file={viewer} onClose={() => setViewer(null)} />
    </Drawer>
  );
}

function EditTask({ task, dir, onDone }: { task: Task; dir: DirUser[]; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ title: task.title, description: task.description, project: task.project, priority: task.priority as string, dueDate: task.dueDate ?? '', assigneeId: task.assigneeId });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const options = useMemo(() => dir, [dir]);
  return (
    <div className="space-y-4 p-5">
      <Field label="Title"><Input value={f.title} onChange={set('title')} /></Field>
      <Field label="Description"><Textarea value={f.description} onChange={set('description')} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Project"><Input value={f.project} onChange={set('project')} /></Field>
        <Field label="Due date"><Input type="date" value={f.dueDate} onChange={set('dueDate')} /></Field>
        <Field label="Priority"><Select value={f.priority} onChange={set('priority')}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p}>{p}</option>)}</Select></Field>
        <Field label="Assignee"><Select value={f.assigneeId} onChange={set('assigneeId')}>{options.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.activeTasks}/{MAX_ACTIVE_PROJECTS})</option>)}</Select></Field>
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onDone}>Cancel</Button>
        <Button loading={busy} icon={<Users className="h-4 w-4" />} onClick={async () => {
          setBusy(true);
          try { await api(`/tasks/${task.id}`, { method: 'PATCH', body: { ...f, dueDate: f.dueDate || null } }); toast.success('Task updated'); onDone(); }
          catch (e) { toast.fromError(e); } finally { setBusy(false); }
        }}>Save changes</Button>
      </div>
    </div>
  );
}
