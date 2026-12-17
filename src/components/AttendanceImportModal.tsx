import { useState } from 'react';
import { FileSpreadsheet, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { cx, minutesToHM } from '../lib/format';
import { Badge, Button, Field, Input, Modal, Select, Tabs } from './ui';

interface Row {
  row: number; employeeText: string; userId: string | null; userName: string | null;
  date: string | null; inTime: string | null; outTime: string | null; mode: string;
  durationMinutes: number | null; status: 'ok' | 'error'; issue: string | null;
}

const MAX_FILE = 3_000_000;

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result));
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(file);
  });
}

function to12h(t: string | null) {
  if (!t) return '—';
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Admin / Team Lead: read attendance from a Google Sheets link or a spreadsheet file with AI, preview, then save. */
export function AttendanceImportModal({ people, onClose, onSaved }: {
  people: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [source, setSource] = useState<'link' | 'file'>('link');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [keep, setKeep] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  const preview = async () => {
    let body: Record<string, string>;
    if (source === 'link') {
      if (!url.trim()) return toast.error('Paste a Google Sheets link');
      body = { url: url.trim() };
    } else {
      if (!file) return toast.error('Choose a spreadsheet file');
      if (file.size > MAX_FILE) return toast.error('File is too large', 'Keep it under 3 MB, or split it by month.');
      body = { file: await readAsBase64(file), fileName: file.name };
    }
    setBusy(true);
    try {
      const r = await api<{ rows: Row[]; sheetRows: number }>('/attendance/import/preview', { body });
      setRows(r.rows);
      setKeep(new Set(r.rows.map((x, i) => (x.status === 'ok' ? i : -1)).filter((i) => i >= 0)));
      if (!r.rows.length) toast.info('No shifts found in that sheet', 'Check it has names, dates and in/out times.');
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };

  const setEmployee = (i: number, userId: string) => {
    setRows((rs) => rs && rs.map((r, j) => (j === i ? { ...r, userId, userName: people.find((p) => p.id === userId)?.name ?? null } : r)));
    setKeep((k) => new Set(k).add(i));
  };

  const save = async () => {
    if (!rows) return;
    const picked = rows.filter((_, i) => keep.has(i) && rows[i].userId);
    if (!picked.length) return toast.error('Select at least one row');
    setBusy(true);
    try {
      const r = await api<{ added: number; skipped: Row[] }>('/attendance/import', { body: { rows: picked } });
      toast.success(`Imported ${r.added} shift${r.added === 1 ? '' : 's'}`, r.skipped.length ? `${r.skipped.length} skipped: ${r.skipped[0].issue}` : undefined);
      onSaved();
      onClose();
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };

  const okCount = rows ? rows.filter((r, i) => keep.has(i) && r.userId).length : 0;
  const fixable = (r: Row) => r.status === 'ok' || /No employee matches/.test(r.issue ?? '');

  return (
    <Modal open wide onClose={onClose} title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-crimson" /> AI attendance import</span>}
      footer={rows
        ? <><Button variant="ghost" onClick={() => setRows(null)}>Back</Button><Button loading={busy} onClick={save} disabled={!okCount}>Import {okCount} shift{okCount === 1 ? '' : 's'}</Button></>
        : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} icon={<Sparkles className="h-4 w-4" />} onClick={preview}>Read with AI</Button></>}>
      {!rows ? (
        <div className="space-y-4">
          <p className="text-sm text-obsidian/60">
            Upload any attendance sheet: names, dates and in/out times in any layout. AI matches each row to an employee and shows a preview. Nothing is saved until you press Import.
          </p>
          <Tabs value={source} onChange={setSource} items={[{ value: 'link', label: 'Google Sheets link' }, { value: 'file', label: 'Upload file' }]} />
          {source === 'link' ? (
            <Field label="Sheet link" hint={'Works for sheets the company Google Drive can open, or sheets shared as "Anyone with the link can view".'}>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" autoCapitalize="none" />
            </Field>
          ) : (
            <Field label="Spreadsheet file" hint="Excel (.xlsx) or CSV, up to 3 MB.">
              <label className="flex min-h-[88px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-black/15 bg-gallery/60 px-4 text-sm text-obsidian/70 hover:bg-gallery">
                <FileSpreadsheet className="h-5 w-5" />
                {file ? <b className="text-obsidian">{file.name}</b> : 'Choose .xlsx or .csv'}
                <input type="file" className="sr-only" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </Field>
          )}
        </div>
      ) : (
        <div>
          <p className="mb-3 text-sm text-obsidian/60">
            {rows.filter((r) => r.status === 'ok').length} of {rows.length} shifts are ready. Rows with a problem are unticked; if a name wasn't matched, pick the employee to include it.
          </p>
          <div className="max-h-[55vh] overflow-auto rounded-xl ring-1 ring-black/[.06]">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white text-left text-xs text-obsidian/50">
                <tr><th className="p-2" /><th className="p-2">Row</th><th className="p-2">Employee</th><th className="p-2">Date</th><th className="p-2">In → Out</th><th className="p-2">Mode</th><th className="p-2 text-right">Hours</th></tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className={cx('border-t border-black/[.05] align-top', !keep.has(i) && 'bg-black/[.02] text-obsidian/50')}>
                    <td className="p-2">
                      <input type="checkbox" className="h-4 w-4 accent-crimson" disabled={!fixable(r) || !r.userId} checked={keep.has(i) && !!r.userId}
                        onChange={(e) => setKeep((k) => { const n = new Set(k); e.target.checked ? n.add(i) : n.delete(i); return n; })} aria-label={`Include row ${r.row}`} />
                    </td>
                    <td className="p-2 text-xs text-obsidian/45">{r.row}</td>
                    <td className="p-2">
                      {r.status === 'ok' || !fixable(r) ? (
                        <span className="font-medium">{r.userName ?? r.employeeText}</span>
                      ) : (
                        <Select value={r.userId ?? ''} onChange={(e) => setEmployee(i, e.target.value)} className="min-h-[36px] w-44 py-1 text-xs">
                          <option value="">"{r.employeeText}" → choose…</option>
                          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                        </Select>
                      )}
                      {r.issue && <p className="mt-0.5 text-xs text-crimson">{r.issue}</p>}
                    </td>
                    <td className="whitespace-nowrap p-2">{r.date ?? '—'}</td>
                    <td className="whitespace-nowrap p-2">{to12h(r.inTime)} → {to12h(r.outTime)}</td>
                    <td className="p-2"><Badge tone={r.mode === 'office' ? 'dark' : r.mode === 'remote' ? 'blue' : 'amber'}>{r.mode}</Badge></td>
                    <td className="p-2 text-right font-semibold">{minutesToHM(r.durationMinutes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}
