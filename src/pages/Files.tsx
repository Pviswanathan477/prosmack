import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Eye, File, FileUp, Folder, HardDrive, Home, Loader2, Paperclip } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { isFolder, listFolder, refreshDriveStatus, type DriveItem } from '../lib/drive';
import { bytes, fmtDate } from '../lib/format';
import { Card, CardHeader, Empty, PageHeader } from '../components/ui';
import { DocViewer, type ViewerFile } from '../components/DocViewer';
import { DriveConnectButton, DriveNotice, useDriveConnected } from '../components/DriveConnect';
import type { Task } from '../../shared/types';

export default function Files() {
  const user = useUser();
  const { can } = useAuth();
  const toast = useToast();
  const connected = useDriveConnected();
  const [trail, setTrail] = useState<{ id: string; name: string }[]>([]);
  const [items, setItems] = useState<DriveItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [viewer, setViewer] = useState<ViewerFile | null>(null);
  const tasks = useAsync(() => (can({ admin: 'tasks', employee: 'tasks' }) ? api<{ tasks: Task[] }>('/tasks?status=') : Promise.resolve({ tasks: [] })), []);
  const attached = useMemo(() => (tasks.data?.tasks ?? []).flatMap((t) => t.files.map((f) => ({ ...f, task: t.title, project: t.project }))), [tasks.data]);

  // Result of the one-time "Connect company Drive" redirect.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('drive') === 'connected') toast.success('Company Google Drive connected', 'Every upload now goes into the company folder.');
    else if (p.get('drive_error')) toast.error('Company Drive not connected', p.get('drive_error') ?? undefined);
    if (p.has('drive') || p.has('drive_error')) { history.replaceState(null, '', window.location.pathname); refreshDriveStatus(); }
  }, []);

  // Start at the company root (managers) or the employee's own folder inside it.
  useEffect(() => {
    if (!connected) return;
    setLoading(true);
    listFolder().then((r) => { setTrail([r.home]); setItems(r.items); })
      .catch((e) => toast.fromError(e, 'Could not open Drive')).finally(() => setLoading(false));
  }, [connected]);

  const open = (next: { id: string; name: string }[]) => {
    setTrail(next);
    setLoading(true);
    listFolder(next[next.length - 1].id).then((r) => setItems(r.items)).catch((e) => toast.fromError(e)).finally(() => setLoading(false));
  };

  return (
    <>
      <PageHeader eyebrow="Google Drive" title="Project Files" subtitle="Company Drive / Employee / DD-MM-YYYY / Project / File — every upload is saved in the company folder." actions={<DriveConnectButton />} />
      {!connected && <div className="mb-5"><DriveNotice /></div>}
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <Card>
          {!connected ? <Empty icon={<HardDrive className="h-5 w-5" />} title="Company Drive not connected" message={user.role === 'employee' ? 'Files will appear here once an Admin connects the company Drive.' : 'Connect the company Google Drive once to browse and save project files.'} action={<DriveConnectButton />} />
              : (
                <>
                  <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-black/[.06] px-3 py-2">
                    {trail.map((c, i) => (
                      <div key={c.id} className="flex items-center gap-1">
                        {i > 0 && <ChevronRight className="h-4 w-4 shrink-0 text-obsidian/30" />}
                        <button onClick={() => open(trail.slice(0, i + 1))} className="flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-sm font-medium hover:bg-gallery">
                          {i === 0 && <Home className="h-4 w-4" />}{c.name}
                        </button>
                      </div>
                    ))}
                  </div>
                  {loading || !items ? <div className="flex justify-center py-16"><Loader2 className="h-5 w-5 animate-spin text-obsidian/40" /></div>
                    : !items.length ? <Empty icon={<Folder className="h-5 w-5" />} title="This folder is empty" message="Files uploaded from tasks will appear here." />
                      : (
                        <ul className="grid gap-2 p-3 sm:grid-cols-2 xl:grid-cols-3">
                          {items.map((it) => (
                            <li key={it.id}>
                              <button onClick={() => (isFolder(it.mimeType) ? open([...trail, { id: it.id, name: it.name }]) : setViewer({ name: it.name, mimeType: it.mimeType, driveId: it.id, webViewLink: it.webViewLink }))}
                                className="flex min-h-[60px] w-full items-center gap-3 rounded-xl border border-black/[.06] p-3 text-left transition hover:border-obsidian/20 hover:bg-gallery">
                                {isFolder(it.mimeType) ? <Folder className="h-5 w-5 shrink-0 fill-amber-100 text-amber-500" /> : <File className="h-5 w-5 shrink-0 text-obsidian/40" />}
                                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{it.name}</p><p className="text-[11px] text-obsidian/45">{isFolder(it.mimeType) ? 'Folder' : bytes(Number(it.size))} · {fmtDate(it.modifiedTime)}</p></div>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                </>
              )}
        </Card>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Preview a local file" subtitle="PDF, images, DOCX, XLSX, ZIP, audio, video" icon={<Eye className="h-4 w-4" />} />
            <label className="m-4 flex min-h-[96px] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-black/10 text-sm text-obsidian/60 hover:border-crimson hover:text-crimson">
              <FileUp className="h-5 w-5" /> Choose a file
              <input type="file" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) setViewer({ name: f.name, mimeType: f.type, blob: f }); e.target.value = ''; }} />
            </label>
          </Card>
          <Card>
            <CardHeader title="Attached to tasks" subtitle={`${attached.length} files`} icon={<Paperclip className="h-4 w-4" />} />
            {!attached.length ? <p className="p-5 text-sm text-obsidian/50">No task files yet.</p> : (
              <ul className="max-h-[420px] divide-y divide-black/[.05] overflow-y-auto">
                {attached.map((f) => (
                  <li key={f.id}>
                    <button onClick={() => setViewer({ name: f.name, mimeType: f.mimeType, driveId: f.id, webViewLink: f.webViewLink })} className="flex min-h-[56px] w-full items-center gap-3 px-5 py-2 text-left hover:bg-gallery">
                      <File className="h-4 w-4 shrink-0 text-obsidian/40" />
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{f.name}</p><p className="truncate text-[11px] text-obsidian/45">{f.task}{f.project ? ` · ${f.project}` : ''}</p></div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <DocViewer file={viewer} onClose={() => setViewer(null)} />
    </>
  );
}
