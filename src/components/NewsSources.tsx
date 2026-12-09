import { useEffect, useState } from 'react';
import { ChevronDown, Radio } from 'lucide-react';
import { api } from '../lib/api';
import { cx } from '../lib/format';
import type { NewsLang } from '../../shared/types';

interface Outlet { name: string; count: number; latest: string | null }

/** Admin view of which outlets are feeding the newsroom right now (stories in the 2-day window). */
export function NewsSources({ lang, refreshKey }: { lang: NewsLang; refreshKey: number }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ outlets: Outlet[]; others: Outlet[] } | null>(null);
  useEffect(() => { if (open) api<{ outlets: Outlet[]; others: Outlet[] }>(`/news/sources?lang=${lang}`).then(setData).catch(() => setData(null)); }, [open, lang, refreshKey]);
  const live = data?.outlets.filter((o) => o.count > 0).length ?? 0;
  return (
    <div className="mb-4 rounded-2xl bg-white ring-1 ring-black/[.06]">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-[44px] w-full items-center gap-2 px-4 text-left text-sm font-semibold">
        <Radio className="h-4 w-4 text-crimson" />
        <span className="flex-1">News sources{data ? <span className="font-normal text-obsidian/55"> · {live} of {data.outlets.length} outlets live</span> : ''}</span>
        <ChevronDown className={cx('h-4 w-4 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="border-t border-black/[.06] p-4">
          {!data ? <p className="text-sm text-obsidian/50">Loading…</p> : (
            <>
              <div className="flex flex-wrap gap-2">
                {data.outlets.map((o) => (
                  <span key={o.name} className={cx('rounded-full px-3 py-1 text-xs font-semibold ring-1', o.count ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-gallery text-obsidian/45 ring-black/5')}>
                    {o.name} · {o.count}
                  </span>
                ))}
              </div>
              {data.others.length > 0 && (
                <p className="mt-3 text-xs text-obsidian/55">Also via topic search: {data.others.slice(0, 20).map((o) => `${o.name} (${o.count})`).join(', ')}{data.others.length > 20 ? '…' : ''}</p>
              )}
              <p className="mt-3 text-xs text-obsidian/45">Counts are stories in today &amp; yesterday that fit your six genres. Grey outlets had none — press Refresh to fetch again.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
