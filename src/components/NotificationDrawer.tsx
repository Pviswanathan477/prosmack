import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlarmClock, Bell, CheckCheck, ClipboardCheck, Clapperboard, Newspaper, Trash2, UserCheck } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { cx, timeAgo } from '../lib/format';
import { Button, Drawer, Empty, Spinner } from './ui';
import type { AppNotification } from '../../shared/types';

const ICONS: Record<string, typeof Bell> = { reminder: AlarmClock, available: UserCheck, review: ClipboardCheck, task: ClipboardCheck, news: Newspaper, fun: Clapperboard };

export function NotificationDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { setUnread } = useAuth();
  const nav = useNavigate();
  const [items, setItems] = useState<AppNotification[] | null>(null);

  const load = async () => {
    const r = await api<{ notifications: AppNotification[]; unread: number }>('/notifications');
    setItems(r.notifications); setUnread(r.unread);
  };
  useEffect(() => { if (open) void load().catch(() => setItems([])); }, [open]);

  const markAll = async () => { await api('/notifications/read', { method: 'POST', body: { all: true } }); await load(); };
  const clearRead = async () => { await api('/notifications', { method: 'DELETE' }); await load(); };
  const openItem = async (n: AppNotification) => {
    if (!n.readAt) await api('/notifications/read', { method: 'POST', body: { ids: [n.id] } }).catch(() => {});
    onClose();
    if (n.link) nav(n.link);
    void load();
  };

  return (
    <Drawer open={open} onClose={onClose} title={<p className="flex items-center gap-2 font-semibold"><Bell className="h-4 w-4" /> Notifications</p>}
      footer={items && items.length > 0 ? (
        <div className="flex gap-2 border-t border-black/[.06] p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
          <Button variant="outline" size="sm" className="flex-1" icon={<CheckCheck className="h-4 w-4" />} onClick={markAll}>Mark all read</Button>
          <Button variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} onClick={clearRead}>Clear read</Button>
        </div>
      ) : undefined}>
      {!items ? <Spinner /> : !items.length ? <Empty icon={<Bell className="h-5 w-5" />} title="You're all caught up" message="Task updates, reviews, reminders and alerts appear here." /> : (
        <ul className="divide-y divide-black/[.05]">
          {items.map((n) => {
            const I = ICONS[n.kind] ?? Bell;
            return (
              <li key={n.id}>
                <button onClick={() => openItem(n)} className={cx('flex w-full gap-3 px-4 py-3.5 text-left transition hover:bg-gallery', !n.readAt && 'bg-crimson-50/40')}>
                  <div className={cx('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', n.kind === 'reminder' ? 'bg-amber-50 text-amber-600' : n.kind === 'available' ? 'bg-emerald-50 text-emerald-600' : n.kind === 'fun' ? 'bg-violet-50 text-violet-600' : 'bg-gallery text-obsidian')}>
                    <I className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-obsidian">{n.title}</p>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-sm text-obsidian/60">{n.body}</p>}
                    <p className="mt-1 text-[11px] text-obsidian/40">{timeAgo(n.createdAt)}</p>
                  </div>
                  {!n.readAt && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-crimson" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Drawer>
  );
}
