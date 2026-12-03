import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { addDays, cx, DAYS, DAYS_FULL, fmtDate, mondayOf, ymd } from '../lib/format';
import { Button, Card, Empty, Field, Input, Modal, PageHeader, Progress, Select, Spinner, Textarea } from '../components/ui';
import type { ScheduleItem } from '../../shared/types';

export default function Schedule() {
  const user = useUser();
  const { can } = useAuth();
  const toast = useToast();
  const mgr = user.role !== 'employee';
  const [week, setWeek] = useState(mondayOf(ymd()));
  const [userId, setUserId] = useState('');
  const [adding, setAdding] = useState<number | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const dir = useAsync(() => (mgr ? api<{ users: { id: string; name: string }[] }>('/directory') : Promise.resolve({ users: [] })), [mgr]);
  useEffect(() => { if (mgr && !userId && dir.data?.users[0]) setUserId(dir.data.users[0].id); }, [dir.data, mgr, userId]);
  const target = mgr ? userId : user.id;
  const data = useAsync(() => (target ? api<{ items: ScheduleItem[] }>(`/schedules?weekStart=${week}${mgr ? `&userId=${target}` : ''}`) : Promise.resolve({ items: [] })), [week, target]);
  const items = data.data?.items ?? [];
  const overall = items.length ? Math.round(items.reduce((s, i) => s + i.progress, 0) / items.length) : 0;
  const todayIdx = week === mondayOf(ymd()) ? (new Date().getDay() + 6) % 7 : -1;

  const update = async (id: string, body: Partial<ScheduleItem>) => {
    try { await api(`/schedules/${id}`, { method: 'PATCH', body }); void data.reload(); } catch (e) { toast.fromError(e); }
  };
  const remove = async (id: string) => {
    try { await api(`/schedules/${id}`, { method: 'DELETE' }); void data.reload(); } catch (e) { toast.fromError(e); }
  };

  return (
    <>
      <PageHeader eyebrow="Office CRM" title="Weekly Work Schedule" subtitle="Day-based milestones for Monday to Saturday — no hourly slots."
        actions={(mgr || can({ employee: 'aiTools' })) && target ? <Button variant="dark" icon={<Sparkles className="h-4 w-4 text-crimson" />} onClick={() => setAiOpen(true)}>AI Auto-Schedule</Button> : undefined} />

      <Card className="mb-5 p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
          <div className="flex items-center gap-2">
            <button onClick={() => setWeek(addDays(week, -7))} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 hover:bg-gallery" aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></button>
            <div className="min-w-[200px] text-center">
              <p className="text-xs text-obsidian/50">Week of</p>
              <p className="font-semibold">{fmtDate(week, { day: 'numeric', month: 'short' })} – {fmtDate(addDays(week, 5), { day: 'numeric', month: 'short', year: 'numeric' })}</p>
            </div>
            <button onClick={() => setWeek(addDays(week, 7))} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 hover:bg-gallery" aria-label="Next week"><ChevronRight className="h-4 w-4" /></button>
            {week !== mondayOf(ymd()) && <Button size="sm" variant="ghost" onClick={() => setWeek(mondayOf(ymd()))}>This week</Button>}
          </div>
          {mgr && (
            <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="lg:w-64">
              {dir.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </Select>
          )}
          <div className="flex flex-1 items-center gap-3 lg:justify-end">
            <span className="text-xs font-semibold text-obsidian/50">Week progress</span>
            <Progress value={overall} className="max-w-[220px]" /><span className="font-serif text-xl font-bold">{overall}%</span>
          </div>
        </div>
      </Card>

      {mgr && !dir.loading && !dir.data?.users.length ? <Card><Empty icon={<CalendarDays className="h-5 w-5" />} title="No employees yet" message="Create employee accounts first." /></Card>
        : data.loading && !data.data ? <Spinner /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
          {DAYS.map((d, idx) => {
            const dayItems = items.filter((i) => i.day === idx);
            return (
              <Card key={d} className={cx('flex flex-col', todayIdx === idx && 'ring-2 ring-crimson/40')}>
                <div className="flex items-center justify-between border-b border-black/[.06] px-4 py-3">
                  <div>
                    <p className={cx('text-sm font-bold', todayIdx === idx && 'text-crimson')}>{DAYS_FULL[idx]}</p>
                    <p className="text-[11px] text-obsidian/45">{fmtDate(addDays(week, idx))}</p>
                  </div>
                  <button onClick={() => setAdding(idx)} className="flex h-10 w-10 items-center justify-center rounded-lg text-obsidian/50 hover:bg-gallery hover:text-obsidian" aria-label={`Add milestone on ${DAYS_FULL[idx]}`}><Plus className="h-4 w-4" /></button>
                </div>
                <div className="flex-1 space-y-2 p-3">
                  {!dayItems.length && <p className="py-4 text-center text-xs text-obsidian/35">No milestones</p>}
                  {dayItems.map((i) => (
                    <div key={i.id} className="group rounded-xl bg-gallery p-3">
                      <div className="flex items-start gap-2">
                        <p className={cx('flex-1 text-sm font-medium', i.progress === 100 && 'text-obsidian/40 line-through')}>{i.title}</p>
                        <button onClick={() => remove(i.id)} className="-m-2 flex h-9 w-9 items-center justify-center rounded-lg text-obsidian/30 hover:text-crimson" aria-label="Delete milestone"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                      {i.notes && <p className="mt-1 text-xs text-obsidian/50">{i.notes}</p>}
                      <div className="mt-2 flex items-center gap-2">
                        <input type="range" min={0} max={100} step={10} defaultValue={i.progress} aria-label="Milestone progress"
                          onPointerUp={(e) => update(i.id, { progress: Number((e.target as HTMLInputElement).value) })}
                          onKeyUp={(e) => update(i.id, { progress: Number((e.target as HTMLInputElement).value) })} className="h-8 flex-1" />
                        <span className="w-9 text-right text-xs font-semibold">{i.progress}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {adding !== null && <AddMilestone day={adding} week={week} userId={mgr ? target : undefined} onClose={() => setAdding(null)} onDone={data.reload} />}
      {aiOpen && <AiScheduleModal week={week} userId={mgr ? target : undefined} onClose={() => setAiOpen(false)} onDone={data.reload} />}
    </>
  );
}

function AddMilestone({ day, week, userId, onClose, onDone }: { day: number; week: string; userId?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Add milestone · ${DAYS_FULL[day]}`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={title.trim().length < 2} onClick={async () => {
      setBusy(true);
      try { await api('/schedules', { body: { day, weekStart: week, title, notes, userId } }); toast.success('Milestone added'); onDone(); onClose(); }
      catch (e) { toast.fromError(e); } finally { setBusy(false); }
    }}>Add</Button></>}>
      <div className="space-y-4">
        <Field label="Milestone"><Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Finish homepage wireframes" /></Field>
        <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} /></Field>
      </div>
    </Modal>
  );
}

function AiScheduleModal({ week, userId, onClose, onDone }: { week: string; userId?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [goals, setGoals] = useState('');
  const [items, setItems] = useState<{ day: number; title: string; notes: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [replace, setReplace] = useState(true);
  return (
    <Modal open onClose={onClose} wide title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-crimson" /> AI Auto-Schedule</span>}
      footer={items ? <><Button variant="ghost" onClick={() => setItems(null)}>Back</Button><Button loading={busy} onClick={async () => {
        setBusy(true);
        try { await api('/schedules/bulk', { body: { userId, weekStart: week, items, replace } }); toast.success('Schedule applied'); onDone(); onClose(); }
        catch (e) { toast.fromError(e); } finally { setBusy(false); }
      }}>Apply to week</Button></> : <><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} icon={<Wand2 className="h-4 w-4" />} onClick={async () => {
        setBusy(true);
        try { const r = await api<{ items: any[] }>('/ai/schedule', { body: { userId, weekStart: week, goals } }); setItems(r.items); }
        catch (e) { toast.fromError(e); } finally { setBusy(false); }
      }}>Generate plan</Button></>}>
      {!items ? (
        <Field label="Goals for this week (optional)" hint="AI combines these with active tasks to plan milestones Mon–Sat.">
          <Textarea value={goals} onChange={(e) => setGoals(e.target.value)} rows={5} placeholder="Ship the client deck by Thursday; prepare for Friday's review…" />
        </Field>
      ) : (
        <div className="space-y-4">
          <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="h-5 w-5 accent-crimson" /> Replace existing milestones for this week</label>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {DAYS_FULL.map((d, idx) => (
              <div key={d} className="rounded-xl bg-gallery p-3">
                <p className="mb-2 text-sm font-bold">{d}</p>
                {items.filter((i) => i.day === idx).map((i, k) => <p key={k} className="mb-1.5 rounded-lg bg-white px-2.5 py-2 text-sm">{i.title}</p>)}
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
