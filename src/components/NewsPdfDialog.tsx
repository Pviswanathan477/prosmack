import { useEffect, useMemo, useState } from 'react';
import { Check, FileDown, Landmark, Moon, Newspaper, Sun, Zap } from 'lucide-react';
import { Button, Modal } from './ui';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { cx } from '../lib/format';
import { buildPdf, newsDay, saveBlob, type PdfPart } from '../lib/newsPdf';
import { DESK_LABELS, GENRE_DESKS, type Briefing, type NewsArticle, type NewsDesk, type NewsLang } from '../../shared/types';

type Kind = 'news' | 'breaking' | 'govt' | 'brief';
type LangSel = NewsLang | 'both';
type Period = 'today' | 'two';
type Slot = 'morning' | 'evening' | 'both';
type Genre = (typeof GENRE_DESKS)[number];

const PRESETS: { label: string; desks: Genre[] }[] = [
  { label: 'Political', desks: ['tn_politics', 'india_politics', 'geopolitics'] },
  { label: 'Economic', desks: ['business', 'economy'] },
  { label: 'Technology', desks: ['technology'] },
  { label: 'Everything', desks: [...GENRE_DESKS] },
];
const LS_KEY = 'psk_news_pdf2';
const KINDS: { v: Kind; label: string; icon: typeof Newspaper }[] = [
  { v: 'news', label: 'News', icon: Newspaper },
  { v: 'breaking', label: 'Breaking', icon: Zap },
  { v: 'govt', label: 'TN Govt', icon: Landmark },
  { v: 'brief', label: 'Briefs', icon: Sun },
];
const TITLES: Record<Exclude<Kind, 'brief'>, Record<NewsLang, string>> = {
  news: { en: 'Daily News Digest', ta: 'தினசரி செய்தி தொகுப்பு' },
  breaking: { en: 'Breaking News', ta: 'பிரேக்கிங் செய்திகள்' },
  govt: { en: 'TN Govt · GOs & Announcements', ta: 'தமிழ்நாடு அரசு அறிவிப்புகள்' },
};
const BRIEF_TITLE = { morning: { en: '7:00 AM Morning Briefing', ta: 'காலை 7 மணி செய்தி விளக்கம்' }, evening: { en: '7:00 PM Evening Briefing', ta: 'மாலை 7 மணி செய்தி விளக்கம்' } };

interface Saved { desks: Genre[]; period: Period; analysis: boolean; langSel: LangSel; slot: Slot }
function loadSaved(lang: NewsLang): Saved {
  const d: Saved = { desks: [...GENRE_DESKS], period: 'today', analysis: true, langSel: lang, slot: new Date().getHours() >= 19 ? 'evening' : 'morning' };
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
    if (v) return { ...d, ...v, desks: Array.isArray(v.desks) ? v.desks.filter((x: any) => (GENRE_DESKS as readonly string[]).includes(x)) : d.desks };
  } catch { /* ignore */ }
  return d;
}

const segBtn = (on: boolean) => cx('min-h-[40px] rounded-lg px-2 text-sm font-semibold', on ? 'bg-white shadow-sm ring-1 ring-black/[.06]' : 'text-obsidian/60');
const label = 'mb-2 text-xs font-bold uppercase tracking-wider text-obsidian/50';

export function NewsPdfDialog({ open, onClose, articles, lang, today, initialKind = 'news' }: {
  open: boolean; onClose: () => void; articles: NewsArticle[]; lang: NewsLang; today: string; initialKind?: Kind;
}) {
  const toast = useToast();
  const init = useMemo(() => loadSaved(lang), [lang]);
  const [kind, setKind] = useState<Kind>(initialKind);
  const [langSel, setLangSel] = useState<LangSel>(init.langSel);
  const [desks, setDesks] = useState<Genre[]>(init.desks);
  const [period, setPeriod] = useState<Period>(init.period);
  const [analysis, setAnalysis] = useState(init.analysis);
  const [slot, setSlot] = useState<Slot>(init.slot);
  const [busy, setBusy] = useState<string | null>(null);
  // Articles per language: the one on screen is passed in; the other is fetched when needed.
  const [byLang, setByLang] = useState<Partial<Record<NewsLang, NewsArticle[]>>>({ [lang]: articles });
  const langs: NewsLang[] = langSel === 'both' ? ['en', 'ta'] : [langSel];

  useEffect(() => {
    if (kind === 'brief') return;
    for (const l of langs) {
      if (byLang[l]) continue;
      api<{ articles: NewsArticle[] }>(`/news?lang=${l}`).then((r) => setByLang((m) => ({ ...m, [l]: r.articles }))).catch(() => setByLang((m) => ({ ...m, [l]: [] })));
    }
  }, [langSel, kind]);

  const pick = (l: NewsLang): { desk: NewsDesk; articles: NewsArticle[] }[] => {
    const all = (byLang[l] ?? []).filter((a) => (kind === 'breaking' ? newsDay(a.publishedAt) === today : period === 'two' || newsDay(a.publishedAt) === today));
    if (kind === 'govt') return [{ desk: 'tn_govt', articles: all.filter((a) => a.desk === 'tn_govt') }];
    const wanted = kind === 'breaking' ? GENRE_DESKS : GENRE_DESKS.filter((d) => desks.includes(d));
    return wanted.map((d) => ({ desk: d, articles: all.filter((a) => a.desk === d && (kind !== 'breaking' || a.breaking)) }));
  };
  const loadingLangs = kind !== 'brief' && langs.some((l) => !byLang[l]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const l of langs) for (const a of (byLang[l] ?? []).filter((x) => period === 'two' || newsDay(x.publishedAt) === today)) c[a.desk] = (c[a.desk] ?? 0) + 1;
    return c;
  }, [byLang, langSel, period, today]);
  const total = kind === 'brief' ? langs.length * (slot === 'both' ? 2 : 1) : langs.reduce((n, l) => n + pick(l).reduce((m, s) => m + s.articles.length, 0), 0);
  const same = (a: readonly string[]) => a.length === desks.length && a.every((d) => desks.includes(d as Genre));
  const toggle = (d: Genre) => setDesks((xs) => (xs.includes(d) ? xs.filter((x) => x !== d) : [...xs, d]));
  const dateLabel = (ymd: string) => new Date(ymd + 'T12:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const yesterday = (() => { const d = new Date(today + 'T12:00:00'); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })();
  const periodLabel = (l: NewsLang) => (period === 'today' || kind === 'breaking' ? `${l === 'ta' ? 'இன்று' : 'Today'} · ${dateLabel(today)}` : `${dateLabel(yesterday)} – ${dateLabel(today)}`);

  const download = async () => {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ desks, period, analysis, langSel, slot })); } catch { /* ignore */ }
    setBusy('Preparing…');
    try {
      let parts: PdfPart[];
      if (kind === 'brief') {
        const slots: ('morning' | 'evening')[] = slot === 'both' ? ['morning', 'evening'] : [slot];
        parts = [];
        for (const l of langs) for (const s of slots) {
          const r = await api<{ briefing: Briefing | null; note: string }>(`/news/briefing?slot=${s}&lang=${l}`);
          if (!r.briefing) continue;
          const b = r.briefing;
          parts.push({ kind: 'brief', lang: l, title: BRIEF_TITLE[b.slot][l], subtitle: dateLabel(String(b.briefDate).slice(0, 10)), markdown: b.content });
        }
        if (!parts.length) { toast.error('No briefing yet', 'The 7 AM and 7 PM briefings appear once they are published.'); return; }
      } else {
        parts = langs.map((l) => ({ kind: 'articles' as const, lang: l, title: TITLES[kind][l], subtitle: periodLabel(l), sections: pick(l), includeAnalysis: analysis }))
          .filter((p) => p.sections.some((s) => s.articles.length));
        if (!parts.length) { toast.error('Nothing to download', kind === 'breaking' ? 'There is no breaking news today.' : 'No stories match these options.'); return; }
      }
      const blob = await buildPdf(parts, (n, of) => setBusy(`Building PDF… ${Math.round((n / of) * 100)}%`));
      const slug = kind === 'brief' ? `brief-${slot === 'both' ? '7am-7pm' : slot === 'morning' ? '7am' : '7pm'}`
        : kind === 'news' ? `news-${PRESETS.find((p) => same(p.desks))?.label.toLowerCase() ?? (desks.length === 1 ? desks[0].replace('_', '-') : 'selected')}`
        : kind === 'breaking' ? 'breaking' : 'tn-govt';
      saveBlob(blob, `prosmack-${slug}-${today}-${langSel === 'both' ? 'en-ta' : langSel}.pdf`);
      toast.success('PDF downloaded', `${(blob.size / 1_000_000).toFixed(1)} MB`);
      onClose();
    } catch (e) { toast.fromError(e, 'Could not build the PDF'); }
    finally { setBusy(null); }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title="Download as PDF"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={!!busy}>Cancel</Button>
        <Button loading={!!busy || loadingLangs} disabled={!total} icon={<FileDown className="h-4 w-4" />} onClick={download}>
          {busy ?? (kind === 'brief' ? 'Download brief' : `Download ${total} stor${total === 1 ? 'y' : 'ies'}`)}
        </Button>
      </>}>
      <div className="space-y-5">
        <div>
          <p className={label}>What</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {KINDS.map(({ v, label: l, icon: I }) => (
              <button key={v} type="button" onClick={() => setKind(v)} aria-pressed={kind === v}
                className={cx('flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl px-2 text-sm font-semibold ring-1', kind === v ? 'bg-obsidian text-white ring-obsidian' : 'bg-white ring-black/10 hover:ring-crimson')}>
                <I className={cx('h-4 w-4', kind === v && 'text-crimson')} />{l}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className={cx(label, 'block')}>Language</span>
          <select value={langSel} onChange={(e) => setLangSel(e.target.value as LangSel)} className="h-11 w-full rounded-xl border border-black/10 bg-white px-3 text-sm font-semibold">
            <option value="en">English</option>
            <option value="ta">தமிழ் (Tamil)</option>
            <option value="both">Both — English + தமிழ்</option>
          </select>
        </label>

        {kind === 'brief' ? (
          <div>
            <p className={label}>Briefing</p>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-gallery p-1">
              {([['morning', '7 AM', Sun], ['evening', '7 PM', Moon], ['both', 'Both', null]] as const).map(([v, l, I]) => (
                <button key={v} type="button" onClick={() => setSlot(v)} className={cx(segBtn(slot === v), 'flex items-center justify-center gap-1.5')}>{I && <I className="h-4 w-4" />}{l}</button>
              ))}
            </div>
            <p className="mt-2 text-xs text-obsidian/50">Today’s briefing; before 7 AM / 7 PM the most recent one is used.</p>
          </div>
        ) : (
          <>
            {kind !== 'breaking' && (
              <div>
                <p className={label}>Period</p>
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-gallery p-1">
                  {([['today', 'Today'], ['two', 'Today & yesterday']] as const).map(([v, l]) => (
                    <button key={v} type="button" onClick={() => setPeriod(v)} className={segBtn(period === v)}>{l}</button>
                  ))}
                </div>
              </div>
            )}
            {kind === 'news' && (
              <div>
                <p className={label}>Genre</p>
                <div className="mb-3 flex flex-wrap gap-2">
                  {PRESETS.map((p) => (
                    <button key={p.label} type="button" onClick={() => setDesks(p.desks)}
                      className={cx('min-h-[36px] rounded-full px-3 text-sm font-semibold ring-1', same(p.desks) ? 'bg-obsidian text-white ring-obsidian' : 'bg-white ring-black/10 hover:ring-crimson')}>{p.label}</button>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  {GENRE_DESKS.map((d) => {
                    const on = desks.includes(d);
                    return (
                      <button key={d} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(d)}
                        className={cx('flex min-h-[48px] items-center gap-3 rounded-xl px-3 text-left text-sm ring-1 transition', on ? 'bg-crimson-50 ring-crimson/40' : 'bg-white ring-black/10 hover:ring-black/20')}>
                        <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-md border', on ? 'border-crimson bg-crimson text-white' : 'border-black/25')}>{on && <Check className="h-3.5 w-3.5" />}</span>
                        <span className="flex-1 font-semibold">{DESK_LABELS[d][lang]}</span>
                        <span className="text-xs text-obsidian/50">{loadingLangs ? '…' : counts[d] ?? 0}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {kind === 'breaking' && <p className="rounded-xl bg-crimson-50 p-3 text-sm text-crimson">Only today’s breaking stories, across all genres.</p>}
            {kind === 'govt' && <p className="rounded-xl bg-gallery p-3 text-sm text-obsidian/70">TNDIPR press releases, Government Orders (அரசாணை), schemes, recruitment and relief announcements.</p>}
            <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-gallery p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-crimson" checked={analysis} onChange={(e) => setAnalysis(e.target.checked)} />
              <span><b>Include AI analysis</b><span className="block text-obsidian/55">Why it matters, business opportunity and implications, where available.</span></span>
            </label>
          </>
        )}
      </div>
    </Modal>
  );
}
