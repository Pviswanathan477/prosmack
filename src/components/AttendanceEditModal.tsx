import { useState } from 'react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { ymd } from '../lib/format';
import { Button, Field, Input, Modal, Select } from './ui';
import type { AttendanceRecord, ShiftMode } from '../../shared/types';

const MODES: ShiftMode[] = ['office', 'remote', 'field'];

function hhmm(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Local date + HH:MM → ISO. An out time earlier than the in time means the shift ran past midnight. */
function toIso(date: string, time: string, after?: Date) {
  const d = new Date(`${date}T${time}:00`);
  if (after && d <= after) d.setDate(d.getDate() + 1);
  return d;
}

/**
 * Admin / Team Lead: correct an attendance record's in/out times and mode, or add a missed shift.
 * `record` set = edit; otherwise add a shift on `day` for one of `people`.
 */
export function AttendanceEditModal({ record, day, people, defaultUserId, onClose, onSaved }: {
  record?: AttendanceRecord | null;
  day: string;
  people: { id: string; name: string }[];
  defaultUserId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  // Adding a shift for today: they're usually still working, so start with the shift open.
  const isToday = (record ? ymd(new Date(record.loginAt)) : day) === ymd();
  const open = record ? !record.logoffAt : true;
  const [f, setF] = useState({
    userId: record?.userId ?? defaultUserId ?? '',
    mode: (record?.mode ?? 'office') as ShiftMode,
    date: record ? ymd(new Date(record.loginAt)) : day,
    inTime: record ? hhmm(record.loginAt) : '09:30',
    outTime: record?.logoffAt ? hhmm(record.logoffAt) : record || isToday ? '' : '18:00',
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));

  const save = async () => {
    if (!record && !f.userId) return toast.error('Choose an employee');
    if (!f.inTime) return toast.error('Enter the in time');
    if (!f.outTime && !open) return toast.error('Enter the out time');
    const loginAt = toIso(f.date, f.inTime);
    const logoffAt = f.outTime ? toIso(f.date, f.outTime, loginAt) : null;
    const fmt = (d: Date) => d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    if (loginAt.getTime() > Date.now()) return toast.error(`In time ${fmt(loginAt)} hasn't happened yet`);
    if (logoffAt && logoffAt.getTime() > Date.now()) {
      return toast.error(`Out time ${fmt(logoffAt)} hasn't happened yet`, 'Leave Out time empty to keep the shift open. It closes when they log off or at the daily cut-off.');
    }
    setBusy(true);
    try {
      const body = { mode: f.mode, loginAt: loginAt.toISOString(), logoffAt: logoffAt ? logoffAt.toISOString() : null };
      if (record) await api(`/attendance/records/${record.id}`, { method: 'PATCH', body });
      else await api('/attendance/records', { body: { ...body, userId: f.userId } });
      toast.success(record ? 'Attendance updated' : 'Shift added');
      onSaved(); onClose();
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={record ? `Edit ${record.userName ?? 'attendance'}` : 'Add shift'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>{record ? 'Save' : 'Add shift'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {!record && (
          <Field label="Employee" className="sm:col-span-2">
            <Select value={f.userId} onChange={set('userId')}>
              <option value="">Choose…</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Date"><Input type="date" value={f.date} max={ymd()} onChange={set('date')} /></Field>
        <Field label="Mode">
          <Select value={f.mode} onChange={set('mode')}>{MODES.map((m) => <option key={m} value={m} className="capitalize">{m[0].toUpperCase() + m.slice(1)}</option>)}</Select>
        </Field>
        <Field label="In time"><Input type="time" value={f.inTime} onChange={set('inTime')} /></Field>
        <Field label="Out time" hint={open ? 'Leave empty if they are still working.' : 'Earlier than the in time = next day.'}>
          <Input type="time" value={f.outTime} onChange={set('outTime')} />
        </Field>
      </div>
      <p className="mt-4 text-xs text-obsidian/50">The employee is notified and the change is kept in the audit log.</p>
    </Modal>
  );
}
