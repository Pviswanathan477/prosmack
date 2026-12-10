import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Bookmark, Landmark, FileDown, BookmarkCheck, ExternalLink, FolderPlus, Languages, Lightbulb, Moon, Newspaper, Plus, RefreshCw, Scale, Sparkles, Sun, Trash2, TrendingUp, WifiOff, X, Zap } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useToast } from '../lib/toast';
import { Markdown } from '../lib/markdown';
import { cx, timeAgo } from '../lib/format';
import { PushSettings } from '../components/PushSettings';
import { Badge, Button, Card, CardHeader, Empty, Input, Modal, PageHeader, Select, Spinner, Tabs } from '../components/ui';
import { NewsPdfDialog } from '../components/NewsPdfDialog';
import { NewsSources } from '../components/NewsSources';
import { DESK_LABELS, GENRE_DESKS, NEWS_DESKS, type Briefing, type NewsArticle, type NewsDesk, type NewsLang } from '../../shared/types';

interface Folder { id: string; name: string }
interface Saved { id: string; folderId: string | null; articleId: string; article: Partial<NewsArticle>; note: string; offline?: boolean }

const LS = {
  news: (l: NewsLang) => `psk_news_${l}`,
  lib: 'psk_news_library',
  pending: 'psk_news_pending_saves',
};
const lsGet = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
const lsSet = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } };

const T = {
  en: { all: 'All desks', why: 'Why it matters', opp: 'Business opportunity', impl: 'Political / industry implications', breaking: 'Breaking', source: 'Read source', empty: 'No stories in the last two days yet.' },
  ta: { all: 'அனைத்தும்', why: 'ஏன் முக்கியம்', opp: 'வணிக வாய்ப்பு', impl: 'அரசியல் / தொழில் தாக்கம்', breaking: 'பிரேக்கிங்', source: 'மூலம்', empty: 'கடந்த இரண்டு நாட்களில் செய்திகள் இல்லை.' },
};

export default function Newsroom() {
  const user = useUser();
  const { ai } = useAuth();
  const toast = useToast();
  const [lang, setLang] = useState<NewsLang>(() => lsGet<NewsLang>('psk_news_lang', 'en'));
  const [desk, setDesk] = useState<NewsDesk | 'all' | 'breaking'>('all');
  const [articles, setArticles] = useState<NewsArticle[] | null>(null);
  const [alerts, setAlerts] = useState<{ id: string; keyword: string }[]>([]);
  const [window_, setWindow] = useState<{ from: string; to: string } | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [lib, setLib] = useState<{ folders: Folder[]; saved: Saved[] }>(() => lsGet(LS.lib, { folders: [], saved: [] }));
  const [saving, setSaving] = useState<NewsArticle | null>(null);
  const [pdfOpen, setPdfOpen] = useState<false | 'news' | 'breaking' | 'govt' | 'brief'>(false);
  const [limit, setLimit] = useState(40);
  type View = 'news' | 'govt' | 'briefing' | 'alerts' | 'library';
  const [view, setViewState] = useState<View>(() => lsGet<View>('psk_news_view', 'news'));
  const setView = (v: View) => { setViewState(v); lsSet('psk_news_view', v); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  const t = T[lang];
  useEffect(() => setLimit(40), [desk, lang, view]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ articles: NewsArticle[]; alerts: any[]; window: any; feedErrors: string[] }>(`/news?lang=${lang}`);
      setArticles(r.articles); setAlerts(r.alerts); setWindow(r.window); setOffline(false);
      lsSet(LS.news(lang), { articles: r.articles, window: r.window, at: Date.now() });
      if (r.feedErrors.length) toast.error('News feeds unreachable', 'Showing cached stories.');
      return r.articles;
    } catch {
      const cached = lsGet<{ articles: NewsArticle[]; window: any } | null>(LS.news(lang), null);
      setArticles(cached?.articles ?? []); setWindow(cached?.window ?? null); setOffline(true);
      return null;
    } finally { setLoading(false); }
  }, [lang]);

  const loadLibrary = useCallback(async () => {
    // Flush saves made while offline.
    const pending = lsGet<Saved[]>(LS.pending, []);
    if (pending.length) {
      const left: Saved[] = [];
      for (const p of pending) { try { await api('/news/saved', { body: { article: p.article, folderId: p.folderId, note: p.note } }); } catch { left.push(p); } }
      lsSet(LS.pending, left);
    }
    try {
      const r = await api<{ folders: Folder[]; saved: Saved[] }>('/news/library');
      const merged = { folders: r.folders, saved: [...lsGet<Saved[]>(LS.pending, []), ...r.saved] };
      setLib(merged); lsSet(LS.lib, merged);
    } catch { setLib({ ...lsGet(LS.lib, { folders: [], saved: [] }) }); }
  }, []);

  useEffect(() => { lsSet('psk_news_lang', lang); void load(); }, [lang, load]);
  useEffect(() => { void loadLibrary(); }, [loadLibrary]);

  // AI enrichment for the visible desk(s), in small bounded batches.
  useEffect(() => {
    if (!articles || !ai.provider || offline) return;
    const want: NewsDesk[] = view === 'govt' ? ['tn_govt'] : desk === 'all' || desk === 'breaking' ? [...GENRE_DESKS] : [desk];
    const desks = want.filter((d) => articles.some((a) => a.desk === d && !a.enriched)).slice(0, 6);
    if (!desks.length) return;
    let alive = true;
    setEnriching(true);
    Promise.all(desks.map((d) => api<{ enriched: number }>('/news/enrich', { body: { lang, desk: d } }).catch(() => ({ enriched: 0 }))))
      .then(async (res) => { if (alive && res.some((r) => r.enriched > 0)) await load(); })
      .finally(() => alive && setEnriching(false));
    return () => { alive = false; };
  }, [desk, view, lang, articles?.length, ai.provider]);

  const shown = useMemo(() => (articles ?? []).filter((a) => view === 'govt' ? a.desk === 'tn_govt'
    : a.desk !== 'tn_govt' && (desk === 'all' || (desk === 'breaking' ? a.breaking : a.desk === desk))), [articles, desk, view]);
  const counts = useMemo(() => Object.fromEntries(NEWS_DESKS.map((d) => [d, (articles ?? []).filter((a) => a.desk === d).length])), [articles]);
  const breakingCount = useMemo(() => (articles ?? []).filter((a) => a.breaking && a.desk !== 'tn_govt').length, [articles]);
  const savedIds = new Set(lib.saved.map((s) => s.articleId));
  const hits = (title: string) => alerts.filter((a) => title.toLowerCase().includes(a.keyword.toLowerCase()));

  const refresh = async () => {
    setLoading(true);
    try { await api('/news/refresh', { body: { lang } }); await load(); toast.success('Feeds refreshed'); }
    catch (e) { toast.fromError(e); setLoading(false); }
  };

  return (
    <>
      <PageHeader eyebrow="Intelligence Newsroom" title={lang === 'ta' ? 'செய்தி அறை' : 'Today & Yesterday'}
        subtitle={window_ ? `Rolling 2-day window · ${window_.from} → ${window_.to} · duplicates removed` : 'Live bilingual intelligence across six desks.'}
        actions={<>
          <div className="flex rounded-xl bg-white p-1 ring-1 ring-black/10">
            {(['en', 'ta'] as const).map((l) => (
              <button key={l} onClick={() => setLang(l)} className={cx('flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-sm font-semibold', lang === l ? 'bg-obsidian text-white' : 'text-obsidian/60')}>
                {l === 'en' ? <><Languages className="h-4 w-4" />English</> : 'தமிழ்'}
              </button>
            ))}
          </div>
          <Button variant="outline" icon={<FileDown className="h-4 w-4" />} onClick={() => setPdfOpen(view === 'govt' ? 'govt' : view === 'briefing' ? 'brief' : desk === 'breaking' ? 'breaking' : 'news')}>Download PDF</Button>
          {user.role !== 'employee' && <Button variant="outline" loading={loading} icon={<RefreshCw className="h-4 w-4" />} onClick={refresh}>Refresh</Button>}
        </>} />

      {pdfOpen && <NewsPdfDialog open initialKind={pdfOpen} onClose={() => setPdfOpen(false)} articles={articles ?? []} lang={lang} today={window_?.to ?? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())} />}

      {offline && <div className="mb-4 flex items-center gap-2 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900"><WifiOff className="h-4 w-4" /> Offline — showing your last saved copy.</div>}

      {/* View toggle: News · Briefings · Alerts · Research */}
      <div className="sticky top-16 z-20 -mx-4 mb-4 bg-gallery/90 px-4 py-2 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div role="tablist" aria-label="Newsroom view" className="grid grid-cols-5 gap-1 rounded-2xl bg-white p-1 shadow-card ring-1 ring-black/[.06] sm:inline-grid sm:min-w-[640px]">
          {([
            { v: 'news', label: 'News', icon: Newspaper, count: (articles ?? []).filter((a) => a.desk !== 'tn_govt').length },
            { v: 'govt', label: 'TN Govt', icon: Landmark, count: counts.tn_govt ?? 0 },
            { v: 'briefing', label: 'Briefings', icon: Sun, count: 0 },
            { v: 'alerts', label: 'Alerts', icon: Bell, count: alerts.length },
            { v: 'library', label: 'Research', icon: Bookmark, count: lib.saved.length },
          ] as const).map(({ v, label, icon: I, count }) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={cx('flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 text-xs font-semibold transition sm:flex-row sm:gap-2 sm:text-sm',
                view === v ? 'bg-obsidian text-white shadow-sm' : 'text-obsidian/60 hover:bg-gallery hover:text-obsidian')}>
              <I className={cx('h-4 w-4', view === v && 'text-crimson')} />
              <span>{label}</span>
              {count > 0 && <span className={cx('hidden rounded-full px-1.5 text-[11px] sm:inline', view === v ? 'bg-white/15' : 'bg-gallery')}>{count}</span>}
            </button>
          ))}
        </div>
      </div>

      {(view === 'news' || view === 'govt') && (
        <>
          {view === 'news' && user.role !== 'employee' && <NewsSources lang={lang} refreshKey={articles?.length ?? 0} />}
          {view === 'news' ? (
            <div className="mb-5">
              <Tabs value={desk} onChange={setDesk} items={[
                { value: 'all', label: t.all },
                { value: 'breaking', label: <span className="inline-flex items-center gap-1"><Zap className="h-3.5 w-3.5 text-crimson" />{t.breaking} <span className="opacity-50">{breakingCount}</span></span> },
                ...GENRE_DESKS.map((d) => ({ value: d, label: <>{DESK_LABELS[d][lang]} <span className="opacity-50">{counts[d] ?? 0}</span></> })),
              ]} />
            </div>
          ) : (
            <Card className="mx-auto mb-5 flex max-w-4xl flex-wrap items-center gap-3 p-4">
              <Landmark className="h-5 w-5 shrink-0 text-crimson" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{lang === 'ta' ? 'தமிழ்நாடு அரசு — அரசாணைகள், செய்தி வெளியீடுகள், அறிவிப்புகள்' : 'Tamil Nadu Government — GOs, TNDIPR press releases & announcements'}</p>
                <p className="text-xs text-obsidian/55">{lang === 'ta' ? 'இன்று மற்றும் நேற்று வெளியான அரசு அறிவிப்புகள்.' : 'Official orders, schemes, inaugurations, recruitment and relief announcements from today and yesterday.'}</p>
              </div>
              <div className="w-full sm:w-auto"><Button size="sm" variant="outline" className="w-full" icon={<FileDown className="h-4 w-4" />} onClick={() => setPdfOpen('govt')}>Download</Button></div>
            </Card>
          )}
          <div className="mx-auto max-w-4xl">
        <div className="space-y-4">
          {enriching && <p className="flex items-center gap-2 text-xs text-obsidian/50"><Sparkles className="h-3.5 w-3.5 animate-pulse text-crimson" /> AI is writing summaries & implications…</p>}
          {!articles ? <Spinner label="Loading the newsroom…" /> : !shown.length ? <Card><Empty icon={<Newspaper className="h-5 w-5" />} title={desk === 'breaking' && view === 'news' ? (lang === 'ta' ? 'இன்று பிரேக்கிங் செய்திகள் இல்லை.' : 'No breaking news today.') : t.empty} /></Card> : shown.slice(0, limit).map((a) => {
            const kw = hits(a.title);
            return (
              <Card key={a.id} className={cx('overflow-hidden', a.breaking && 'ring-2 ring-crimson/50')}>
                <div className="p-5">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {a.breaking && <Badge tone="red"><Zap className="h-3 w-3" />{t.breaking}</Badge>}
                    <Badge tone="dark">{DESK_LABELS[a.desk][lang]}</Badge>
                    {kw.map((k) => <Badge key={k.id} tone="amber"><Bell className="h-3 w-3" />{k.keyword}</Badge>)}
                    <span className="text-obsidian/50">{a.source} · {timeAgo(a.publishedAt)}</span>
                  </div>
                  <a href={a.link} target="_blank" rel="noopener noreferrer" className="mt-3 block font-serif text-xl font-bold leading-snug hover:text-crimson" lang={lang}>{a.title}</a>
                  {a.summary.length > 0 && <ul className="mt-3 space-y-1 text-sm text-obsidian/75" lang={lang}>
                    {a.summary.slice(0, 3).map((s, i) => <li key={i} className="flex gap-2"><span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-crimson" />{s}</li>)}
                  </ul>}
                </div>
                {(a.whyItMatters || a.businessOpportunity || a.implications) && <div className="grid gap-px bg-black/[.05] sm:grid-cols-3" lang={lang}>
                  {[{ i: Lightbulb, h: t.why, v: a.whyItMatters }, { i: TrendingUp, h: t.opp, v: a.businessOpportunity }, { i: Scale, h: t.impl, v: a.implications }].map(({ i: I, h, v }) => (
                    <div key={h} className="bg-gallery/60 p-4">
                      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-obsidian/50"><I className="h-3.5 w-3.5 text-crimson" />{h}</p>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-obsidian/75">{v}</p>
                    </div>
                  ))}
                </div>}
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <a href={a.link} target="_blank" rel="noopener noreferrer" className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-obsidian/70 hover:text-crimson"><ExternalLink className="h-4 w-4" />{t.source}</a>
                  <button onClick={() => setSaving(a)} className="flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold hover:bg-gallery">
                    {savedIds.has(a.id) ? <><BookmarkCheck className="h-4 w-4 text-crimson" />Saved</> : <><Bookmark className="h-4 w-4" />Save</>}
                  </button>
                </div>
              </Card>
            );
          })}
          {shown.length > limit && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" onClick={() => setLimit((n) => n + 40)}>Show more · {shown.length - limit} left</Button>
            </div>
          )}
        </div>
          </div>
        </>
      )}

      <div className="mx-auto max-w-3xl">
        {view === 'briefing' && <BriefingPanel lang={lang} />}
        {view === 'alerts' && <div className="space-y-4"><AlertsPanel alerts={alerts} onChange={load} lang={lang} /><PushSettings compact /></div>}
        {view === 'library' && <LibraryPanel lib={lib} onChange={loadLibrary} />}
      </div>

      {saving && <SaveModal article={saving} lib={lib} onClose={() => setSaving(null)} onSaved={loadLibrary} />}
    </>
  );
}

function BriefingPanel({ lang }: { lang: NewsLang }) {
  const [slot, setSlot] = useState<'morning' | 'evening'>(new Date().getHours() >= 19 ? 'evening' : 'morning');
  const [data, setData] = useState<{ briefing: Briefing | null; note: string } | null>(null);
  useEffect(() => {
    setData(null);
    const key = `psk_brief_${lang}_${slot}`;
    api<{ briefing: Briefing | null; note: string }>(`/news/briefing?slot=${slot}&lang=${lang}`)
      .then((r) => { setData(r); lsSet(key, r); })
      .catch(() => setData(lsGet(key, { briefing: null, note: 'Offline — no cached briefing.' })));
  }, [slot, lang]);
  return (
    <Card>
      <CardHeader title={slot === 'morning' ? '7:00 AM Morning Briefing' : '7:00 PM Evening Briefing'} icon={slot === 'morning' ? <Sun className="h-4 w-4 text-amber-500" /> : <Moon className="h-4 w-4" />}
        action={<div className="flex rounded-lg bg-gallery p-0.5">{(['morning', 'evening'] as const).map((s) => <button key={s} onClick={() => setSlot(s)} className={cx('min-h-[36px] rounded-md px-2.5 text-xs font-semibold capitalize', slot === s ? 'bg-white shadow-sm' : 'text-obsidian/50')}>{s}</button>)}</div>} />
      <div className="p-5 text-sm sm:p-7" lang={lang}>
        {!data ? <Spinner /> : (
          <>
            {data.note && <p className="mb-3 rounded-xl bg-gallery p-3 text-xs text-obsidian/60">{data.note}</p>}
            {data.briefing ? <Markdown text={data.briefing.content} /> : <p className="text-obsidian/50">No briefing available yet.</p>}
          </>
        )}
      </div>
    </Card>
  );
}

interface AlertMatch { id: string; keyword: string; terms: string[]; total: number; articles: { id: string; lang: NewsLang; title: string; link: string; source: string; publishedAt: string }[] }

function AlertsPanel({ alerts, onChange, lang }: { alerts: { id: string; keyword: string }[]; onChange: () => void; lang: NewsLang }) {
  const toast = useToast();
  const [kw, setKw] = useState('');
  const [matches, setMatches] = useState<AlertMatch[] | null>(null);
  const loadMatches = useCallback(() => { api<{ matches: AlertMatch[] }>('/news/alerts/matches').then((r) => setMatches(r.matches)).catch(() => setMatches([])); }, []);
  useEffect(() => { loadMatches(); }, [loadMatches, alerts.length]);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('/news/alerts', { body: { keyword: kw } }); setKw(''); toast.success('Alert added', 'You’ll be notified when a headline matches — in English or Tamil.'); onChange(); }
    catch (err) { toast.fromError(err); }
  };
  const remove = async (id: string) => { await api(`/news/alerts/${id}`, { method: 'DELETE' }).catch(() => {}); onChange(); };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Keyword alerts" subtitle="Checked every few minutes across all outlets, in English and Tamil. Matches go to your bell and, if turned on below, to this device." icon={<Bell className="h-4 w-4" />} />
        <form onSubmit={add} className="flex gap-2 p-4">
          <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="e.g. CM, TVK, DMK, RBI, Chennai" />
          <Button type="submit" disabled={kw.trim().length < 2} icon={<Plus className="h-4 w-4" />} aria-label="Add alert" />
        </form>
        {!alerts.length && <p className="px-4 pb-4 text-sm text-obsidian/45">No alerts yet. Add a keyword above.</p>}
      </Card>
      {alerts.map((a) => {
        const m = matches?.find((x) => x.id === a.id);
        return (
          <Card key={a.id}>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3">
              <Badge tone="amber"><Bell className="h-3 w-3" />{a.keyword}</Badge>
              {m && m.terms.length > 1 && <span className="text-xs text-obsidian/50">also matches {m.terms.slice(1, 5).join(', ')}</span>}
              <span className="ml-auto text-xs text-obsidian/50">{m ? `${m.total} in 2 days` : '…'}</span>
              <button onClick={() => remove(a.id)} className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/5" aria-label={`Remove ${a.keyword}`}><X className="h-4 w-4" /></button>
            </div>
            {m && (m.articles.length ? (
              <ul className="divide-y divide-black/[.05] border-t border-black/[.06]">
                {m.articles.slice(0, 6).map((n) => (
                  <li key={n.id} className="px-4 py-2.5">
                    <a href={n.link} target="_blank" rel="noopener noreferrer" lang={n.lang} className="line-clamp-2 text-sm font-semibold hover:text-crimson">{n.title}</a>
                    <p className="mt-0.5 text-[11px] text-obsidian/45">{n.source} · {timeAgo(n.publishedAt)} · {n.lang === 'ta' ? 'தமிழ்' : 'English'}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="border-t border-black/[.06] px-4 py-3 text-sm text-obsidian/45">{lang === 'ta' ? 'இதுவரை பொருந்தும் செய்திகள் இல்லை.' : 'No matching headlines yet — you’ll be notified as soon as one appears.'}</p>)}
          </Card>
        );
      })}
    </div>
  );
}

function LibraryPanel({ lib, onChange }: { lib: { folders: Folder[]; saved: Saved[] }; onChange: () => void }) {
  const toast = useToast();
  const [folder, setFolder] = useState<string>('');
  const [name, setName] = useState('');
  const list = lib.saved.filter((s) => !folder || s.folderId === folder);
  return (
    <Card>
      <CardHeader title="Research folders" subtitle="Saved articles sync to your account" icon={<FolderPlus className="h-4 w-4" />} />
      <div className="space-y-3 p-4">
        <form onSubmit={async (e) => { e.preventDefault(); try { await api('/news/folders', { body: { name } }); setName(''); onChange(); } catch (err) { toast.fromError(err); } }} className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New folder name" />
          <Button type="submit" variant="dark" disabled={!name.trim()} icon={<Plus className="h-4 w-4" />} aria-label="Create folder" />
        </form>
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
          <button onClick={() => setFolder('')} className={cx('min-h-[36px] whitespace-nowrap rounded-full px-3 text-xs font-semibold', !folder ? 'bg-obsidian text-white' : 'bg-gallery')}>All ({lib.saved.length})</button>
          {lib.folders.map((f) => (
            <span key={f.id} className={cx('inline-flex items-center whitespace-nowrap rounded-full text-xs font-semibold', folder === f.id ? 'bg-obsidian text-white' : 'bg-gallery')}>
              <button onClick={() => setFolder(f.id)} className="min-h-[36px] pl-3 pr-1">{f.name} ({lib.saved.filter((s) => s.folderId === f.id).length})</button>
              <button onClick={async () => { if (confirm(`Delete folder “${f.name}”? Saved articles are kept.`)) { await api(`/news/folders/${f.id}`, { method: 'DELETE' }).catch(() => {}); setFolder(''); onChange(); } }} className="flex h-8 w-8 items-center justify-center opacity-60" aria-label={`Delete ${f.name}`}><X className="h-3 w-3" /></button>
            </span>
          ))}
        </div>
      </div>
      <ul className="max-h-[50vh] divide-y divide-black/[.05] overflow-y-auto border-t border-black/[.06]">
        {!list.length && <li className="p-4 text-sm text-obsidian/45">Nothing saved here yet.</li>}
        {list.map((s) => (
          <li key={s.id} className="flex gap-2 px-4 py-3">
            <div className="min-w-0 flex-1">
              <a href={s.article.link} target="_blank" rel="noopener noreferrer" className="line-clamp-2 text-sm font-semibold hover:text-crimson">{s.article.title}</a>
              <p className="mt-0.5 text-[11px] text-obsidian/45">{s.article.source}{s.offline ? ' · saved offline' : ''}</p>
              {s.note && <p className="mt-1 text-xs text-obsidian/60">“{s.note}”</p>}
            </div>
            {!s.offline && <button onClick={async () => { await api(`/news/saved/${s.id}`, { method: 'DELETE' }).catch(() => {}); onChange(); }} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-obsidian/35 hover:text-crimson" aria-label="Remove"><Trash2 className="h-4 w-4" /></button>}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function SaveModal({ article, lib, onClose, onSaved }: { article: NewsArticle; lib: { folders: Folder[] }; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const existing = lsGet<{ saved: Saved[] }>(LS.lib, { saved: [] }).saved.find((s) => s.articleId === article.id);
  const [folderId, setFolderId] = useState(existing?.folderId ?? '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [busy, setBusy] = useState(false);
  const payload = { id: article.id, title: article.title, link: article.link, source: article.source, desk: article.desk, lang: article.lang, publishedAt: article.publishedAt, summary: article.summary, whyItMatters: article.whyItMatters };
  const save = async () => {
    setBusy(true);
    try { await api('/news/saved', { body: { article: payload, folderId: folderId || null, note } }); toast.success('Saved to research'); }
    catch {
      const pending = lsGet<Saved[]>(LS.pending, []);
      lsSet(LS.pending, [...pending.filter((p) => p.articleId !== article.id), { id: `offline-${article.id}`, folderId: folderId || null, articleId: article.id, article: payload, note, offline: true }]);
      toast.info('Saved offline', 'It will sync when you’re back online.');
    } finally { setBusy(false); onSaved(); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title="Save to research" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} icon={<Bookmark className="h-4 w-4" />}>Save</Button></>}>
      <p className="mb-4 font-serif text-lg font-bold leading-snug">{article.title}</p>
      <div className="space-y-4">
        <label className="block"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-obsidian/60">Folder</span>
          <Select value={folderId} onChange={(e) => setFolderId(e.target.value)}><option value="">No folder</option>{lib.folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>
        </label>
        <label className="block"><span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-obsidian/60">Note</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why are you saving this?" />
        </label>
      </div>
    </Modal>
  );
}
