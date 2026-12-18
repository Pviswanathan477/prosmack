import { useState } from 'react';
import { BellRing, Cake, CalendarHeart, Flag, PartyPopper, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { useAsync } from '../lib/useAsync';
import { cx, fmtDate } from '../lib/format';
import { Button, Card, CardHeader, Field, Input, Modal, Select, Spinner, Textarea } from './ui';
import { MARK_LABEL, type CalendarDay, type CalendarHoliday, type CalendarMark, type MarkKind } from '../../shared/types';

export const HOLIDAY_STYLE: Record<CalendarHoliday['kind'], { label: string; chip: string; tone: 'red' | 'amber' | 'violet' | 'gray' }> = {
  weekend: { label: 'Weekend', chip: 'bg-crimson-50 text-crimson', tone: 'red' },
  govt: { label: 'Public holiday', chip: 'bg-crimson text-white', tone: 'red' },
  company: { label: 'Company holiday', chip: 'bg-violet-100 text-violet-700', tone: 'violet' },
  festival: { label: 'Bank-only holiday', chip: 'bg-amber-100 text-amber-800', tone: 'amber' },
};
export const MARK_STYLE: Record<MarkKind, { chip: string; tone: 'blue' | 'red' | 'gray' | 'violet' }> = {
  meeting: { chip: 'bg-sky-100 text-sky-700', tone: 'blue' },
  project_alert: { chip: 'bg-orange-100 text-orange-700', tone: 'red' },
  reminder: { chip: 'bg-black/[.06] text-obsidian/70', tone: 'gray' },
  holiday: { chip: 'bg-violet-100 text-violet-700', tone: 'violet' },
};
const MARK_ICON: Record<MarkKind, typeof Users> = { meeting: Users, project_alert: BellRing, reminder: Flag, holiday: PartyPopper };

/** Holidays, birthdays and marked dates for one day (used in Today's special and the day popup). */
export function DayEvents({ day, canDelete, onDeleted, compact }: { day: CalendarDay; canDelete?: (m: CalendarMark) => boolean; onDeleted?: () => void; compact?: boolean }) {
  const toast = useToast();
  const remove = async (m: CalendarMark) => {
    if (!confirm(`Remove "${m.title}" from the calendar?`)) return;
    try { await api(`/calendar/marks/${m.id}`, { method: 'DELETE' }); toast.success('Removed'); onDeleted?.(); } catch (e) { toast.fromError(e); }
  };
  const marks = day.marks.filter((m) => m.kind !== 'holiday');
  return (
    <ul className={cx('space-y-2', compact && 'text-sm')}>
      {day.holidays.map((h, i) => (
        <li key={`h${i}`} className="flex items-start gap-2.5">
          <PartyPopper className="mt-0.5 h-4 w-4 shrink-0 text-crimson" />
          <div className="min-w-0 flex-1"><p className="font-semibold">{h.name}</p><p className="text-xs text-obsidian/50">{HOLIDAY_STYLE[h.kind].label} · {h.source}</p></div>
        </li>
      ))}
      {day.birthdays.map((b) => (
        <li key={b.userId} className="flex items-start gap-2.5">
          <Cake className="mt-0.5 h-4 w-4 shrink-0 text-pink-600" />
          <p className="font-semibold">{b.name}'s birthday 🎉</p>
        </li>
      ))}
      {marks.map((m) => {
        const Icon = MARK_ICON[m.kind];
        return (
          <li key={m.id} className="flex items-start gap-2.5">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-obsidian/60" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{m.time && <span className="mr-1 text-obsidian/60">{m.time}</span>}{m.title}</p>
              <p className="text-xs text-obsidian/50">{MARK_LABEL[m.kind]} · {m.visibility === 'me' ? 'only you' : `by ${m.mine ? 'you' : m.createdByName}`}</p>
              {m.notes && <p className="mt-0.5 whitespace-pre-wrap text-xs text-obsidian/70">{m.notes}</p>}
            </div>
            {canDelete?.(m) && (
              <button onClick={() => remove(m)} aria-label={`Remove ${m.title}`} className="flex h-8 w-8 items-center justify-center rounded-lg text-obsidian/50 hover:bg-crimson-50 hover:text-crimson"><Trash2 className="h-4 w-4" /></button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function TodaySpecial({ today }: { today: CalendarDay }) {
  const empty = !today.holidays.length && !today.birthdays.length && !today.marks.length;
  return (
    <Card>
      <CardHeader title="Today's special" subtitle={fmtDate(today.date, { weekday: 'long', day: 'numeric', month: 'long' })} icon={<CalendarHeart className="h-4 w-4 text-crimson" />} />
      <div className="p-5">{empty ? <p className="text-sm text-obsidian/55">A regular working day. Nothing marked for today.</p> : <DayEvents day={today} compact />}</div>
    </Card>
  );
}

/** Mark a date: meeting, project alert or reminder (anyone); company holiday (Admins and Developers). */
export function MarkDateModal({ date, canHoliday, onClose, onSaved }: { date: string; canHoliday: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ date, title: '', kind: 'meeting' as MarkKind, time: '', notes: '', visibility: 'everyone' as 'everyone' | 'me' });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const save = async () => {
    if (f.title.trim().length < 2) return toast.error('Enter a title');
    setBusy(true);
    try {
      await api('/calendar/marks', { body: { ...f, time: f.time || null } });
      toast.success(f.visibility === 'everyone' || f.kind === 'holiday' ? 'Date marked for everyone' : 'Date marked');
      onSaved(); onClose();
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Mark a date"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Mark date</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" className="sm:col-span-2"><Input value={f.title} onChange={set('title')} placeholder="e.g. Client review meeting" maxLength={160} autoFocus /></Field>
        <Field label="Type">
          <Select value={f.kind} onChange={set('kind')}>
            {(['meeting', 'project_alert', 'reminder', ...(canHoliday ? ['holiday'] : [])] as MarkKind[]).map((k) => <option key={k} value={k}>{MARK_LABEL[k]}</option>)}
          </Select>
        </Field>
        <Field label="Date"><Input type="date" value={f.date} onChange={set('date')} /></Field>
        <Field label="Time" hint="Optional"><Input type="time" value={f.time} onChange={set('time')} /></Field>
        <Field label="Who sees it">
          <Select value={f.kind === 'holiday' ? 'everyone' : f.visibility} onChange={set('visibility')} disabled={f.kind === 'holiday'}>
            <option value="everyone">Everyone (sends an alert)</option>
            <option value="me">Only me</option>
          </Select>
        </Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={3} value={f.notes} onChange={set('notes')} maxLength={1000} placeholder="Agenda, project name, link…" /></Field>
      </div>
    </Modal>
  );
}

/** Developer: add or change employees' birthdays. */
export function BirthdaysModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const list = useAsync(() => api<{ users: { id: string; name: string; role: string; department: string; birthDate: string | null }[] }>('/calendar/birthdays'), []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (id: string, value: string | null) => {
    setBusy(id);
    try {
      await api(`/calendar/birthdays/${id}`, { method: 'PUT', body: { birthDate: value } });
      toast.success(value ? 'Birthday saved' : 'Birthday removed');
      setDraft((d) => { const n = { ...d }; delete n[id]; return n; });
      await list.reload(); onSaved();
    } catch (e) { toast.fromError(e); } finally { setBusy(null); }
  };
  return (
    <Modal open onClose={onClose} title="Employee birthdays" wide>
      <p className="mb-3 text-sm text-obsidian/60">Birthdays show on everyone's attendance calendar and in Today's special. Only the day and month are shown to others.</p>
      {list.loading && !list.data ? <Spinner /> : (
        <ul className="divide-y divide-black/[.05]">
          {list.data?.users.map((u) => {
            const value = draft[u.id] ?? u.birthDate ?? '';
            const changed = draft[u.id] !== undefined && draft[u.id] !== (u.birthDate ?? '');
            return (
              <li key={u.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-[140px] flex-1"><p className="text-sm font-semibold">{u.name}</p><p className="text-xs capitalize text-obsidian/50">{u.role}{u.department ? ` · ${u.department}` : ''}</p></div>
                <div className="w-44 shrink-0"><Input type="date" value={value} onChange={(e) => setDraft((d) => ({ ...d, [u.id]: e.target.value }))} aria-label={`${u.name} birthday`} /></div>
                <Button size="sm" loading={busy === u.id} disabled={!changed || !value} onClick={() => save(u.id, value)}>Save</Button>
                {u.birthDate && <Button size="sm" variant="ghost" disabled={busy === u.id} onClick={() => save(u.id, null)} aria-label={`Clear ${u.name} birthday`}><Trash2 className="h-4 w-4" /></Button>}
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

