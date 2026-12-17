import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, Pencil, Plus, Sparkles } from 'lucide-react';
import { api, download } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { Markdown } from '../lib/markdown';
import { cx, fmtTime, minutesToHM, ymd } from '../lib/format';
import { Badge, Button, Card, CardHeader, Modal, PageHeader, Select, Spinner } from '../components/ui';
import { ShiftCard } from '../components/ShiftCard';
import { ShiftControls } from '../components/ShiftControls';
import { AttendanceEditModal } from '../components/AttendanceEditModal';
import { AttendanceImportModal } from '../components/AttendanceImportModal';
import { canEditAttendance, isTeamLead, type AttendanceRecord } from '../../shared/types';

const MODE_TONE = { office: 'dark', remote: 'blue', field: 'amber' } as const;
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function shiftMonth(m: string, d: number) {
  const [y, mo] = m.split('-').map(Number);
  const dt = new Date(y, mo - 1 + d, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export default function Attendance() {
  const user = useUser();
  const { can } = useAuth();
  const toast = useToast();
  const mgr = user.role !== 'employee';
  // Admins and Team Leads see the whole team and can correct in/out times.
  const editor = canEditAttendance(user);
  const teamLead = isTeamLead(user);
  const canEditRecord = (r: AttendanceRecord) => editor && !(teamLead && r.userId === user.id);
  const [editing, setEditing] = useState<AttendanceRecord | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [month, setMonth] = useState(ymd().slice(0, 7));
  const [userId, setUserId] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [insights, setInsights] = useState<{ insights: string; stats: any[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const dir = useAsync(() => (editor ? api<{ users: { id: string; name: string }[] }>('/attendance/people') : Promise.resolve({ users: [] })), [editor]);
  const data = useAsync(() => api<{ records: AttendanceRecord[] }>(`/attendance?month=${month}${userId ? `&userId=${userId}` : ''}`), [month, userId]);

  const byDay = useMemo(() => {
    const m = new Map<string, AttendanceRecord[]>();
    for (const r of data.data?.records ?? []) m.set(r.workDate, [...(m.get(r.workDate) ?? []), r]);
    return m;
  }, [data.data]);

  const [y, mo] = month.split('-').map(Number);
  const first = new Date(y, mo - 1, 1);
  const daysIn = new Date(y, mo, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const cells = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)];
  const totalMin = (data.data?.records ?? []).reduce((s, r) => s + (r.durationMinutes ?? 0), 0);
  const today = ymd();

  const runInsights = async () => {
    setBusy(true);
    try { setInsights(await api('/ai/attendance-insights', { body: { month, userId: userId || undefined } })); }
    catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Attendance & Shifts" subtitle="Shift login / logoff with Office, Remote and Field modes."
        actions={<>
          {editor && <Button variant="outline" icon={<FileSpreadsheet className="h-4 w-4" />} onClick={() => setImporting(true)}>Import sheet</Button>}
          <Button variant="dark" loading={busy} icon={<Sparkles className="h-4 w-4 text-crimson" />} onClick={runInsights}>AI insights</Button>
          {(!mgr || can({ admin: 'exports' })) && <Button variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => download(`/attendance/export?month=${month}${userId ? `&userId=${userId}` : ''}`).catch((e) => toast.fromError(e))}>Export CSV</Button>}
        </>} />

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <Card>
          <div className="flex flex-col gap-3 border-b border-black/[.06] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <button onClick={() => setMonth(shiftMonth(month, -1))} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 hover:bg-gallery" aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></button>
              <p className="min-w-[150px] text-center font-serif text-lg font-bold">{first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
              <button onClick={() => setMonth(shiftMonth(month, 1))} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 hover:bg-gallery" aria-label="Next month"><ChevronRight className="h-4 w-4" /></button>
            </div>
            <div className="flex items-center gap-3">
              {editor && (
                <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="sm:w-56">
                  <option value="">Whole team</option>
                  {dir.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              )}
              <span className="whitespace-nowrap text-sm text-obsidian/60">Total <b className="text-obsidian">{minutesToHM(totalMin)}</b></span>
            </div>
          </div>
          {data.loading && !data.data ? <Spinner /> : (
            <div className="p-2 sm:p-4">
              <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase tracking-wider text-obsidian/40">{WEEK.map((d) => <div key={d} className="py-2">{d}</div>)}</div>
              <div className="grid grid-cols-7 gap-1">
                {cells.map((c, i) => {
                  if (!c) return <div key={`e${i}`} />;
                  const recs = byDay.get(c) ?? [];
                  const mins = recs.reduce((s, r) => s + (r.durationMinutes ?? 0), 0);
                  const people = new Set(recs.map((r) => r.userId)).size;
                  const sunday = new Date(c + 'T00:00:00').getDay() === 0;
                  return (
                    <button key={c} onClick={() => (recs.length || (editor && c <= today)) && setDay(c)}
                      className={cx('flex min-h-[64px] flex-col rounded-xl p-1.5 text-left transition sm:min-h-[92px] sm:p-2',
                        recs.length ? 'bg-emerald-50 hover:bg-emerald-100' : sunday ? 'bg-black/[.02]' : 'bg-gallery/70',
                        c === today && 'ring-2 ring-crimson')}>
                      <span className={cx('text-xs font-bold', c === today && 'text-crimson')}>{Number(c.slice(8))}</span>
                      {recs.length > 0 && (
                        <div className="mt-auto space-y-1">
                          {userId || !editor ? (
                            <span className={cx('hidden rounded px-1 text-[10px] font-semibold capitalize sm:inline-block', recs[0].mode === 'office' ? 'bg-obsidian text-white' : recs[0].mode === 'remote' ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700')}>{recs[0].mode}</span>
                          ) : <span className="block text-[10px] font-semibold text-emerald-700">{people} present</span>}
                          <span className="block text-[10px] text-obsidian/60 sm:text-[11px]">{(mins / 60).toFixed(1)}h</span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-5">
          <ShiftCard onChange={data.reload} />
          {mgr && <ShiftControls onChange={data.reload} />}
          {insights && (
            <Card>
              <CardHeader title="AI attendance insights" icon={<Sparkles className="h-4 w-4 text-crimson" />} />
              <div className="p-5 text-sm"><Markdown text={insights.insights} /></div>
              {insights.stats.length > 0 && (
                <div className="border-t border-black/[.06] p-4">
                  <table className="w-full text-xs">
                    <thead className="text-left text-obsidian/45"><tr><th className="pb-2">Employee</th><th className="pb-2 text-right">Days</th><th className="pb-2 text-right">Hours</th></tr></thead>
                    <tbody>{insights.stats.map((s) => <tr key={s.name} className="border-t border-black/[.04]"><td className="py-1.5">{s.name}</td><td className="text-right">{s.daysPresent}</td><td className="text-right">{s.totalHours}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      <Modal open={!!day && !editing} onClose={() => setDay(null)} title={day ? new Date(day + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : ''}
        footer={editor && day ? <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>Add shift</Button> : undefined}>
        {day && !(byDay.get(day) ?? []).length && <p className="py-3 text-sm text-obsidian/55">No shifts recorded on this day.</p>}
        <ul className="divide-y divide-black/[.05]">
          {(day ? byDay.get(day) ?? [] : []).map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{r.userName}</p>
                <p className="text-xs text-obsidian/55">{fmtTime(r.loginAt)} → {r.logoffAt ? fmtTime(r.logoffAt) : 'on shift'}{r.closedBy === 'auto' ? ' · auto-ended' : r.closedBy === 'admin' ? ' · ended by Admin' : ''}{r.editedAt ? ` · edited${r.editedByName ? ` by ${r.editedByName}` : ''}` : ''}</p>
              </div>
              <Badge tone={MODE_TONE[r.mode]}>{r.mode}</Badge>
              <span className="w-16 text-right text-sm font-semibold">{minutesToHM(r.durationMinutes)}</span>
              {canEditRecord(r) && (
                <button onClick={() => setEditing(r)} aria-label={`Edit ${r.userName ?? 'shift'}`}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-obsidian/60 ring-1 ring-black/10 hover:bg-gallery hover:text-obsidian"><Pencil className="h-4 w-4" /></button>
              )}
            </li>
          ))}
        </ul>
      </Modal>

      {importing && <AttendanceImportModal people={dir.data?.users ?? []} onClose={() => setImporting(false)} onSaved={data.reload} />}
      {editing && day && (
        <AttendanceEditModal record={editing === 'new' ? null : editing} day={day} people={dir.data?.users ?? []}
          defaultUserId={userId || undefined} onClose={() => setEditing(null)} onSaved={data.reload} />
      )}
    </>
  );
}
