import { useMemo, useState } from 'react';
import { Cake, CalendarPlus, ChevronLeft, ChevronRight, Download, FileSpreadsheet, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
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
import { BirthdaysModal, DayEvents, HOLIDAY_STYLE, MARK_STYLE, MarkDateModal, TodaySpecial } from '../components/CalendarExtras';
import { canEditAttendance, isTeamLead, type AttendanceRecord, type CalendarDay, type CalendarMark, type CalendarMonth } from '../../shared/types';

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
  const canDeleteRecord = user.role === 'admin' || user.role === 'developer';
  const canDeleteMark = (m: CalendarMark) => m.mine || user.role === 'admin' || user.role === 'developer';
  const [marking, setMarking] = useState<string | null>(null);
  const [birthdays, setBirthdays] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [editing, setEditing] = useState<AttendanceRecord | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [month, setMonth] = useState(ymd().slice(0, 7));
  const [userId, setUserId] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [insights, setInsights] = useState<{ insights: string; stats: any[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const dir = useAsync(() => (editor ? api<{ users: { id: string; name: string }[] }>('/attendance/people') : Promise.resolve({ users: [] })), [editor]);
  const data = useAsync(() => api<{ records: AttendanceRecord[] }>(`/attendance?month=${month}${userId ? `&userId=${userId}` : ''}`), [month, userId]);

  const cal = useAsync(() => api<CalendarMonth>(`/calendar?month=${month}`), [month]);
  const calByDay = useMemo(() => {
    const m = new Map<string, CalendarDay>();
    const get = (d: string) => { let v = m.get(d); if (!v) m.set(d, (v = { date: d, holidays: [], birthdays: [], marks: [] })); return v; };
    for (const h of cal.data?.holidays ?? []) get(h.date).holidays.push(h);
    for (const b of cal.data?.birthdays ?? []) get(b.date).birthdays.push(b);
    for (const k of cal.data?.marks ?? []) if (k.kind !== 'holiday') get(k.date).marks.push(k);
    return m;
  }, [cal.data]);
  const upcoming = useMemo(() => {
    const t = ymd();
    return [...calByDay.values()].filter((d) => d.date > t && (d.birthdays.length || d.marks.length || d.holidays.some((h) => h.kind !== 'weekend')))
      .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  }, [calByDay]);
  const leaveDays = useMemo(() => [...calByDay.values()].filter((d) => d.holidays.some((h) => h.kind !== 'festival')).length, [calByDay]);

  const deleteRecord = async (r: AttendanceRecord) => {
    if (!confirm(`Delete ${r.userName ?? 'this'}'s shift ${fmtTime(r.loginAt)} → ${r.logoffAt ? fmtTime(r.logoffAt) : 'on shift'}? This cannot be undone.`)) return;
    setDeleting(r.id);
    try { await api(`/attendance/records/${r.id}`, { method: 'DELETE' }); toast.success('Attendance deleted'); await data.reload(); }
    catch (e) { toast.fromError(e); } finally { setDeleting(null); }
  };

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
          <Button variant="outline" icon={<CalendarPlus className="h-4 w-4" />} onClick={() => setMarking(today)}>Mark a date</Button>
          {user.role === 'developer' && <Button variant="outline" icon={<Cake className="h-4 w-4" />} onClick={() => setBirthdays(true)}>Birthdays</Button>}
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
                  const info = calByDay.get(c);
                  const off = info?.holidays.find((h) => h.kind !== 'festival');
                  const festival = info?.holidays.find((h) => h.kind === 'festival');
                  const marks = info?.marks ?? [];
                  const bdays = info?.birthdays ?? [];
                  return (
                    <button key={c} onClick={() => setDay(c)}
                      title={[...(info?.holidays.map((h) => h.name) ?? []), ...bdays.map((b) => `${b.name}'s birthday`), ...marks.map((m) => m.title)].join('\n') || undefined}
                      className={cx('flex min-h-[64px] flex-col rounded-xl p-1.5 text-left transition sm:min-h-[104px] sm:p-2',
                        recs.length ? 'bg-emerald-50 hover:bg-emerald-100' : off ? 'bg-crimson-50/70 hover:bg-crimson-50' : 'bg-gallery/70 hover:bg-gallery',
                        c === today && 'ring-2 ring-crimson')}>
                      <span className="flex items-center gap-1">
                        <span className={cx('text-xs font-bold', (c === today || off) && 'text-crimson')}>{Number(c.slice(8))}</span>
                        {bdays.length > 0 && <Cake className="h-3 w-3 text-pink-600" aria-label="Birthday" />}
                        {marks.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-sky-500 sm:hidden" />}
                      </span>
                      {off && <span className={cx('mt-0.5 hidden truncate rounded px-1 text-[10px] font-semibold sm:block', HOLIDAY_STYLE[off.kind].chip)}>{off.kind === 'weekend' ? 'Weekend off' : off.name}</span>}
                      {!off && festival && <span className={cx('mt-0.5 hidden truncate rounded px-1 text-[10px] font-semibold sm:block', HOLIDAY_STYLE.festival.chip)}>{festival.name}</span>}
                      {marks.slice(0, 1).map((m) => <span key={m.id} className={cx('mt-0.5 hidden truncate rounded px-1 text-[10px] font-semibold sm:block', MARK_STYLE[m.kind].chip)}>{m.time ? `${m.time} ` : ''}{m.title}</span>)}
                      {marks.length > 1 && <span className="hidden text-[10px] text-obsidian/50 sm:block">+{marks.length - 1} more</span>}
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
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11px] text-obsidian/60">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-emerald-200" />Present</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-crimson-50 ring-1 ring-crimson/30" />Sunday / TN Govt holiday (leave)</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-amber-100" />Bank-only holiday</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-sky-100" />Meeting</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded bg-orange-100" />Project alert</span>
                <span className="flex items-center gap-1.5"><Cake className="h-3 w-3 text-pink-600" />Birthday</span>
                {cal.data && <span className="ml-auto">{leaveDays} holiday{leaveDays === 1 ? '' : 's'} this month{!cal.data.tamilNaduListed && ` · Tamil Nadu holiday list for ${month.slice(0, 4)} not added yet`}</span>}
              </div>
            </div>
          )}
        </Card>

        <div className="space-y-5">
          {cal.data && <TodaySpecial today={cal.data.today} />}
          <ShiftCard onChange={data.reload} />
          {mgr && <ShiftControls onChange={data.reload} />}
          {upcoming.length > 0 && (
            <Card>
              <CardHeader title="Coming up this month" icon={<CalendarPlus className="h-4 w-4 text-crimson" />} />
              <ul className="divide-y divide-black/[.05] px-5">
                {upcoming.map((d) => (
                  <li key={d.date} className="py-3">
                    <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-obsidian/45">{new Date(d.date + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</p>
                    <DayEvents day={{ ...d, holidays: d.holidays.filter((h) => h.kind !== 'weekend') }} compact />
                  </li>
                ))}
              </ul>
            </Card>
          )}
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
        footer={day ? <>
          <Button variant="outline" icon={<CalendarPlus className="h-4 w-4" />} onClick={() => { setMarking(day); setDay(null); }}>Mark this date</Button>
          {editor && day <= today && <Button variant="outline" icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>Add shift</Button>}
        </> : undefined}>
        {day && calByDay.get(day) && (
          <div className="mb-3 rounded-xl bg-gallery/70 p-3"><DayEvents day={calByDay.get(day)!} canDelete={canDeleteMark} onDeleted={cal.reload} compact /></div>
        )}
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
              {canDeleteRecord && (
                <button onClick={() => deleteRecord(r)} disabled={deleting === r.id} aria-label={`Delete ${r.userName ?? 'shift'}`}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-crimson/70 ring-1 ring-crimson/20 hover:bg-crimson-50 hover:text-crimson disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
              )}
            </li>
          ))}
        </ul>
      </Modal>

      {marking && <MarkDateModal date={marking} canHoliday={user.role !== 'employee'} onClose={() => setMarking(null)} onSaved={cal.reload} />}
      {birthdays && <BirthdaysModal onClose={() => setBirthdays(false)} onSaved={cal.reload} />}
      {importing && <AttendanceImportModal people={dir.data?.users ?? []} onClose={() => setImporting(false)} onSaved={data.reload} />}
      {editing && day && (
        <AttendanceEditModal record={editing === 'new' ? null : editing} day={day} people={dir.data?.users ?? []}
          defaultUserId={userId || undefined} onClose={() => setEditing(null)} onSaved={data.reload} />
      )}
    </>
  );
}
