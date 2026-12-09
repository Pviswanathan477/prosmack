import { useMemo, useState } from 'react';
import { Check, FileDown } from 'lucide-react';
import { Button, Modal } from './ui';
import { useToast } from '../lib/toast';
import { cx } from '../lib/format';
import { buildNewsPdf, newsDay, saveBlob } from '../lib/newsPdf';
import { DESK_LABELS, NEWS_DESKS, type NewsArticle, type NewsDesk, type NewsLang } from '../../shared/types';

const PRESETS: { label: string; desks: NewsDesk[] }[] = [
  { label: 'Political', desks: ['tn_politics', 'india_politics', 'geopolitics'] },
  { label: 'Economic', desks: ['business', 'economy'] },
  { label: 'Technology', desks: ['technology'] },
  { label: 'Everything', desks: [...NEWS_DESKS] },
];
const LS_KEY = 'psk_news_pdf';
type Period = 'today' | 'two';

function load(): { desks: NewsDesk[]; period: Period; analysis: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (v && Array.isArray(v.desks)) return { desks: v.desks.filter((d: any) => NEWS_DESKS.includes(d)), period: v.period === 'two' ? 'two' : 'today', analysis: v.analysis !== false };
  } catch { /* ignore */ }
  return { desks: [...NEWS_DESKS], period: 'today', analysis: true };
}

export function NewsPdfDialog({ open, onClose, articles, lang, today }: { open: boolean; onClose: () => void; articles: NewsArticle[]; lang: NewsLang; today: string }) {
  const toast = useToast();
  const init = useMemo(load, []);
  const [desks, setDesks] = useState<NewsDesk[]>(init.desks);
  const [period, setPeriod] = useState<Period>(init.period);
  const [analysis, setAnalysis] = useState(init.analysis);
  const [busy, setBusy] = useState<string | null>(null);

  const inPeriod = useMemo(() => articles.filter((a) => period === 'two' || newsDay(a.publishedAt) === today), [articles, period, today]);
  const counts = useMemo(() => Object.fromEntries(NEWS_DESKS.map((d) => [d, inPeriod.filter((a) => a.desk === d).length])) as Record<NewsDesk, number>, [inPeriod]);
  const ordered = NEWS_DESKS.filter((d) => desks.includes(d));
  const total = ordered.reduce((n, d) => n + counts[d], 0);
  const toggle = (d: NewsDesk) => setDesks((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]));
  const same = (a: NewsDesk[]) => a.length === desks.length && a.every((d) => desks.includes(d));

  const dateLabel = (ymd: string) => new Date(ymd + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const yesterday = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })();

  const download = async () => {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ desks, period, analysis })); } catch { /* ignore */ }
    setBusy('Preparing…');
    try {
      const blob = await buildNewsPdf({
        lang, desks: ordered, articles: inPeriod, includeAnalysis: analysis,
        periodLabel: period === 'today' ? `${lang === 'ta' ? 'இன்று' : 'Today'} · ${dateLabel(today)}` : `${dateLabel(yesterday)} – ${dateLabel(today)}`,
        onProgress: (n, of) => setBusy(`Building PDF… ${Math.round((n / of) * 100)}%`),
      });
      const slug = PRESETS.find((p) => same(p.desks))?.label.toLowerCase() ?? (ordered.length === 1 ? ordered[0].replace('_', '-') : 'selected');
      saveBlob(blob, `prosmack-news-${today}-${slug}${lang === 'ta' ? '-ta' : ''}.pdf`);
      toast.success('PDF downloaded', `${total} stories · ${(blob.size / 1_000_000).toFixed(1)} MB`);
      onClose();
    } catch (e) { toast.fromError(e, 'Could not build the PDF'); }
    finally { setBusy(null); }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="Download news as PDF"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={!!busy}>Cancel</Button>
        <Button loading={!!busy} disabled={!total} icon={<FileDown className="h-4 w-4" />} onClick={download}>{busy ?? `Download ${total} stories`}</Button>
      </>}>
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-obsidian/50">Period</p>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-gallery p-1">
            {([['today', 'Today'], ['two', 'Today & yesterday']] as const).map(([v, l]) => (
              <button key={v} type="button" onClick={() => setPeriod(v)} className={cx('min-h-[40px] rounded-lg text-sm font-semibold', period === v ? 'bg-white shadow-sm ring-1 ring-black/[.06]' : 'text-obsidian/60')}>{l}</button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-obsidian/50">Genre</p>
          <div className="mb-3 flex flex-wrap gap-2">
            {PRESETS.map((p) => (
              <button key={p.label} type="button" onClick={() => setDesks(p.desks)}
                className={cx('min-h-[36px] rounded-full px-3 text-sm font-semibold ring-1', same(p.desks) ? 'bg-obsidian text-white ring-obsidian' : 'bg-white ring-black/10 hover:ring-crimson')}>{p.label}</button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {NEWS_DESKS.map((d) => {
              const on = desks.includes(d);
              return (
                <button key={d} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(d)}
                  className={cx('flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left text-sm ring-1 transition', on ? 'bg-crimson-50 ring-crimson/40' : 'bg-white ring-black/10 hover:ring-black/20')}>
                  <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-crimson bg-crimson text-white' : 'border-black/25')}>{on && <Check className="h-3.5 w-3.5" />}</span>
                  <span className="flex-1 font-semibold">{DESK_LABELS[d][lang]}</span>
                  <span className="text-xs text-obsidian/50">{counts[d]}</span>
                </button>
              );
            })}
          </div>
        </div>
        <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-gallery p-3 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-crimson" checked={analysis} onChange={(e) => setAnalysis(e.target.checked)} />
          <span><b>Include AI analysis</b><span className="block text-obsidian/55">Why it matters, business opportunity and implications, where available.</span></span>
        </label>
        <p className="text-xs text-obsidian/50">Language: <b>{lang === 'ta' ? 'தமிழ்' : 'English'}</b> — switch with the language toggle above to download the other edition.</p>
      </div>
    </Modal>
  );
}
