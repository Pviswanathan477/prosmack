import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, CheckCircle2, CloudOff, CloudUpload, Eye, FilePlus2, Lightbulb, Paperclip, Pencil, Plus, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { useAsync } from '../lib/useAsync';
import { bytes, fmtDate } from '../lib/format';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea } from '../components/ui';
import { DocViewer, type ViewerFile } from '../components/DocViewer';
import { fetchDraftBlob, uploadDraftFile, type DriveMove, type UpcomingProject, type UPFile } from '../lib/upcomingProjects';
import { MAX_ACTIVE_PROJECTS } from '../../shared/types';

type View = 'draft' | 'confirmed';
interface DirUser { id: string; name: string; department: string; activeTasks: number }
interface ListResp { projects: UpcomingProject[]; drafts: number; limits: { maxFileBytes: number; maxFiles: number } }

export default function UpcomingProjects() {
  const toast = useToast();
  const [view, setView] = useState<View>('draft');
  const [editing, setEditing] = useState<UpcomingProject | 'new' | null>(null);
  const [confirming, setConfirming] = useState<UpcomingProject | null>(null);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const list = useAsync(() => api<ListResp>(`/upcoming-projects?status=${view}`), [view]);
  const dir = useAsync(() => api<{ users: DirUser[] }>('/directory'), []);
  const reload = () => { void list.reload(); void dir.reload(); };

  const openFile = async (f: UPFile) => {
    if (f.status === 'in_drive') { setViewer({ name: f.name, mimeType: f.mimeType, driveId: f.driveFileId ?? undefined, webViewLink: f.driveLink ?? undefined }); return; }
    try { setViewer({ name: f.name, mimeType: f.mimeType, blob: await fetchDraftBlob(f.id) }); } catch (e) { toast.fromError(e); }
  };
  const remove = async (p: UpcomingProject) => {
    if (!window.confirm(`Delete the draft "${p.name}"? Its held files are deleted too.`)) return;
    try { await api(`/upcoming-projects/${p.id}`, { method: 'DELETE' }); toast.success('Draft deleted'); reload(); }
    catch (e) { toast.fromError(e); }
  };
  const retryDrive = async (p: UpcomingProject) => {
    try {
      const r = await api<{ drive: DriveMove }>(`/upcoming-projects/${p.id}/move-to-drive`, { body: {} });
      driveToast(toast, r.drive); reload();
    } catch (e) { toast.fromError(e); }
  };

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Upcoming Projects"
        subtitle="Draft projects with just a name and a company. Nothing is assigned and nothing goes to Google Drive until you confirm the project."
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>New draft</Button>} />

      <div className="mb-4">
        <Tabs value={view} onChange={setView} items={[
          { value: 'draft', label: <>Drafts{list.data && view === 'draft' ? ` (${list.data.drafts})` : ''}</> },
          { value: 'confirmed', label: 'Confirmed' },
        ]} />
      </div>

      {list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !list.data?.projects.length ? (
        <Card><Empty icon={<Lightbulb className="h-5 w-5" />}
          title={view === 'draft' ? 'No upcoming projects' : 'Nothing confirmed yet'}
          message={view === 'draft' ? 'Add a draft for a project that is coming up. You can confirm and assign it later.' : 'Confirmed drafts show here with the employee they went to.'} /></Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.data.projects.map((p) => {
            const held = p.files.filter((f) => f.status === 'staged').length;
            return (
              <Card key={p.id} className="flex h-full flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  {p.status === 'draft' ? <Badge tone="amber">Draft</Badge> : <Badge tone="green"><CheckCircle2 className="h-3 w-3" /> Confirmed</Badge>}
                  {p.status === 'draft' && (
                    <div className="flex gap-1">
                      <button className="flex h-8 w-8 items-center justify-center rounded-lg text-obsidian/45 hover:bg-black/5" aria-label="Edit" onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></button>
                      <button className="flex h-8 w-8 items-center justify-center rounded-lg text-obsidian/45 hover:bg-crimson-50 hover:text-crimson" aria-label="Delete" onClick={() => remove(p)}><Trash2 className="h-4 w-4" /></button>
                    </div>
                  )}
                </div>
                <p className="mt-3 line-clamp-2 font-semibold">{p.name}</p>
                <p className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-obsidian/60"><Building2 className="h-3.5 w-3.5 shrink-0" />{p.company}</p>
                {p.notes && <p className="mt-2 line-clamp-3 whitespace-pre-line text-xs text-obsidian/55">{p.notes}</p>}

                {p.files.length > 0 && (
                  <ul className="mt-3 space-y-1">
                    {p.files.map((f) => (
                      <li key={f.id} className="flex items-center gap-2 text-xs">
                        <Paperclip className="h-3.5 w-3.5 shrink-0 text-obsidian/40" />
                        <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => openFile(f)}>{f.name}</button>
                        <span className="shrink-0 text-obsidian/40">{bytes(f.size)}</span>
                        {f.status === 'staged'
                          ? <span title="Held here. Goes to Google Drive when the project is confirmed."><CloudOff className="h-3.5 w-3.5 text-obsidian/35" /></span>
                          : <span title={f.drivePath ?? 'In Google Drive'}><CloudUpload className="h-3.5 w-3.5 text-emerald-600" /></span>}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-auto pt-4">
                  {p.status === 'draft' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs text-obsidian/40">Added {fmtDate(p.createdAt)}{p.createdByName ? ` by ${p.createdByName}` : ''}</span>
                      <Button size="sm" icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => setConfirming(p)}>Confirm project</Button>
                    </div>
                  ) : (
                    <div className="space-y-2 text-xs text-obsidian/55">
                      <p>Assigned to <b className="text-obsidian">{p.assigneeName ?? '(task deleted)'}</b> on {fmtDate(p.confirmedAt)}{p.confirmedByName ? ` by ${p.confirmedByName}` : ''}</p>
                      <div className="flex flex-wrap gap-2">
                        {p.taskId && <Link to="/crm/tasks" className="font-semibold text-crimson hover:underline">Open in Tasks</Link>}
                        {held > 0 && <button className="font-semibold text-crimson hover:underline" onClick={() => retryDrive(p)}>Move {held} held file{held > 1 ? 's' : ''} to Drive</button>}
                      </div>
                    </div>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editing && <DraftModal project={editing === 'new' ? null : editing} limits={list.data?.limits} onClose={() => setEditing(null)} onSaved={reload} onOpenFile={openFile} />}
      {confirming && <ConfirmModal project={confirming} dir={dir.data?.users ?? []} onClose={() => setConfirming(null)} onDone={reload} />}
      <DocViewer file={viewer} onClose={() => setViewer(null)} />
    </>
  );
}

function driveToast(toast: ReturnType<typeof useToast>, d: DriveMove) {
  if (!d.staged) return;
  if (d.error) toast.error(`${d.moved} of ${d.staged} files moved to Google Drive`, d.error);
  else toast.success(`${d.moved} file${d.moved === 1 ? '' : 's'} saved to Google Drive`);
}

function DraftModal({ project, limits, onClose, onSaved, onOpenFile }: {
  project: UpcomingProject | null; limits?: ListResp['limits']; onClose: () => void; onSaved: () => void; onOpenFile: (f: UPFile) => void;
}) {
  const toast = useToast();
  const [f, setF] = useState({ name: project?.name ?? '', company: project?.company ?? '', notes: project?.notes ?? '' });
  const [files, setFiles] = useState<UPFile[]>(project?.files ?? []);
  const [pending, setPending] = useState<File[]>([]);
  const [busy, setBusy] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const maxFiles = limits?.maxFiles ?? 10;
  const maxBytes = limits?.maxFileBytes ?? 4_000_000;

  const pick = (list: FileList | null) => {
    const add = Array.from(list ?? []);
    const tooBig = add.filter((x) => x.size > maxBytes);
    if (tooBig.length) toast.error('Some files are too large', `${tooBig.map((x) => x.name).join(', ')} (max ${bytes(maxBytes)} each)`);
    const ok = add.filter((x) => x.size <= maxBytes).slice(0, Math.max(0, maxFiles - files.length - pending.length));
    setPending([...pending, ...ok]);
    if (input.current) input.current.value = '';
  };
  const dropHeld = async (file: UPFile) => {
    try { await api(`/upcoming-projects/files/${file.id}`, { method: 'DELETE' }); setFiles(files.filter((x) => x.id !== file.id)); onSaved(); }
    catch (e) { toast.fromError(e); }
  };
  const save = async () => {
    setBusy('save');
    try {
      const r = project
        ? await api<{ project: UpcomingProject }>(`/upcoming-projects/${project.id}`, { method: 'PATCH', body: f })
        : await api<{ project: UpcomingProject }>('/upcoming-projects', { body: f });
      let failed = 0;
      for (const [i, file] of pending.entries()) {
        setBusy(`Uploading ${i + 1}/${pending.length}`);
        try { await uploadDraftFile(r.project.id, file); } catch (e) { failed++; toast.fromError(e, `Could not add ${file.name}`); }
      }
      toast.success(project ? 'Draft updated' : 'Draft added', pending.length && !failed ? 'Files are held here, not in Google Drive, until you confirm.' : undefined);
      onSaved(); onClose();
    } catch (e) { toast.fromError(e, 'Could not save draft'); } finally { setBusy(''); }
  };

  return (
    <Modal open onClose={onClose} title={project ? 'Edit draft' : 'New upcoming project'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button loading={!!busy} disabled={f.name.trim().length < 2 || !f.company.trim()} onClick={save}>{busy && busy !== 'save' ? busy : project ? 'Save draft' : 'Add draft'}</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Project name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Website revamp" autoFocus /></Field>
          <Field label="Company"><Input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} placeholder="Client company" /></Field>
        </div>
        <Field label="Notes (optional)"><Textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} rows={3} placeholder="Anything to remember before it starts" /></Field>
        <Field label="Files (optional)" hint="Held in Prosmack only. They are saved to Google Drive when the project is confirmed.">
          <div className="space-y-2">
            {files.map((x) => (
              <div key={x.id} className="flex items-center gap-2 rounded-xl bg-black/[.03] px-3 py-2 text-sm">
                <CloudOff className="h-4 w-4 shrink-0 text-obsidian/40" />
                <span className="min-w-0 flex-1 truncate">{x.name}</span>
                <span className="text-xs text-obsidian/40">{bytes(x.size)}</span>
                <button aria-label="View" className="text-obsidian/45 hover:text-obsidian" onClick={() => onOpenFile(x)}><Eye className="h-4 w-4" /></button>
                <button aria-label="Remove" className="text-obsidian/45 hover:text-crimson" onClick={() => dropHeld(x)}><X className="h-4 w-4" /></button>
              </div>
            ))}
            {pending.map((x, i) => (
              <div key={`${x.name}-${i}`} className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm">
                <Paperclip className="h-4 w-4 shrink-0 text-amber-700" />
                <span className="min-w-0 flex-1 truncate">{x.name}</span>
                <span className="text-xs text-obsidian/40">{bytes(x.size)}</span>
                <button aria-label="Remove" className="text-obsidian/45 hover:text-crimson" onClick={() => setPending(pending.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
              </div>
            ))}
            <input ref={input} type="file" multiple hidden onChange={(e) => pick(e.target.files)} />
            {files.length + pending.length < maxFiles && (
              <Button variant="ghost" size="sm" icon={<FilePlus2 className="h-4 w-4" />} onClick={() => input.current?.click()}>Add files</Button>
            )}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

function ConfirmModal({ project, dir, onClose, onDone }: { project: UpcomingProject; dir: DirUser[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    assigneeId: '', title: project.name, priority: 'medium', dueDate: '',
    description: [`Company: ${project.company}`, project.notes].filter(Boolean).join('\n\n'),
  });
  const [busy, setBusy] = useState(false);
  const held = project.files.filter((x) => x.status === 'staged').length;
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ drive: DriveMove }>(`/upcoming-projects/${project.id}/confirm`, { body: { ...f, dueDate: f.dueDate || undefined } });
      toast.success('Project confirmed', `${project.name} is now a task for ${dir.find((u) => u.id === f.assigneeId)?.name ?? 'the employee'}.`);
      driveToast(toast, r.drive);
      onDone(); onClose();
    } catch (e) { toast.fromError(e, 'Could not confirm project'); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-crimson" /> Confirm {project.name}</span>}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.assigneeId || f.title.trim().length < 2} onClick={submit}>Confirm & assign</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-obsidian/60">
          Confirming assigns this project to an employee as a task{held ? `, and saves its ${held} held file${held > 1 ? 's' : ''} to Google Drive under that employee's folder` : ''}.
        </p>
        <Field label="Assign to">
          <Select value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>
            <option value="">Select…</option>
            {dir.map((u) => <option key={u.id} value={u.id} disabled={u.activeTasks >= MAX_ACTIVE_PROJECTS}>{u.name} — {u.activeTasks}/{MAX_ACTIVE_PROJECTS}{u.activeTasks >= MAX_ACTIVE_PROJECTS ? ' (full)' : ''}</option>)}
          </Select>
        </Field>
        <Field label="Task title"><Input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Description"><Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={3} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Priority"><Select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>{['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
          <Field label="Due date"><Input type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}
