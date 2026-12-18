import { useEffect, useState } from 'react';
import { Cake } from 'lucide-react';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { ymd } from '../lib/format';
import { Button, Field, Input, Modal } from './ui';

const KEY = 'psk_birthday_later';

/** Asks a signed-in user for their birthday until they save it. "Later" asks again next session. */
export function BirthdayPrompt() {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    try { if (sessionStorage.getItem(KEY)) return; } catch { /* ignore */ }
    api<{ ask: boolean }>('/calendar/my-birthday').then((r) => { if (alive && r.ask) setOpen(true); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!open) return null;
  const later = () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* ignore */ } setOpen(false); };
  const save = async () => {
    if (!date) return toast.error('Choose your birthday');
    setBusy(true);
    try {
      await api('/calendar/my-birthday', { method: 'PUT', body: { birthDate: date } });
      toast.success('Birthday saved', 'It will show on the team calendar.');
      setOpen(false);
    } catch (e) { toast.fromError(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={later} title={<span className="flex items-center gap-2"><Cake className="h-5 w-5 text-pink-600" />When is your birthday?</span>}
      footer={<><Button variant="ghost" onClick={later}>Later</Button><Button loading={busy} onClick={save}>Save birthday</Button></>}>
      <p className="mb-4 text-sm text-obsidian/65">We'll mark it on the team calendar so everyone can wish you. Only the day and month are shown to others.</p>
      <Field label="Date of birth"><Input type="date" value={date} max={ymd()} min="1930-01-01" onChange={(e) => setDate(e.target.value)} autoFocus /></Field>
    </Modal>
  );
}
