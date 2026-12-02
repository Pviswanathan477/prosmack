import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Bookmark,
  BookmarkCheck,
  ExternalLink,
  Filter,
  FolderPlus,
  Globe,
  Newspaper,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Moon,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { apiRequest } from '../lib/api';
import { loadOfflineNewsCache, persistOfflineNewsCache } from '../lib/offlineStorage';
import {
  DailyBriefing,
  KeywordAlert,
  NewsArticle,
  NewsCategory,
  NewsLanguage,
  ResearchFolder,
  SavedArticleRecord,
} from '../types';
import {
  filterTodayAndYesterdayNews,
  formatDateDDMMYYYY,
  formatTwoDayWindowLabel,
  getNewsDayLabel,
  sanitizeExternalUrl,
} from '../utils/crmLogic';

interface EnrichedArticle extends NewsArticle {
  matchedAlerts?: string[];
}

interface NewsroomPanelProps {
  onToast: (message: string, tone?: 'info' | 'error') => void;
  refreshTick?: number;
}

const CATEGORIES: Array<{ id: 'All' | NewsCategory; coverage: string }> = [
  { id: 'All', coverage: 'All 6 segregated intelligence desks (duplicates removed)' },
  { id: NewsCategory.TAMIL_NADU, coverage: 'TN politics, TN politicians, TN parties & TN Government' },
  { id: NewsCategory.POLITICS, coverage: 'India politics, Indian politicians, Parliament & state politics' },
  { id: NewsCategory.INTERNATIONAL, coverage: 'Geopolitics, world leaders, diplomacy, wars & tariffs' },
  { id: NewsCategory.BUSINESS, coverage: 'Companies, startups, funding, earnings, markets & industry' },
  { id: NewsCategory.ECONOMY, coverage: 'RBI, GDP, inflation, GST, Union Budget, tax & macro policy' },
  { id: NewsCategory.TECHNOLOGY, coverage: 'AI, semiconductors, ISRO/space, cybersecurity, robotics & digital tech' },
];

type NewsSubView = 'feed' | 'headlines' | 'briefings' | 'alerts' | 'library';

export const NewsroomPanel: React.FC<NewsroomPanelProps> = ({ onToast, refreshTick = 0 }) => {
  const isOnline = useOnlineStatus();
  const [subView, setSubView] = useState<NewsSubView>('feed');
  const [selectedCategory, setSelectedCategory] = useState<'All' | NewsCategory>('All');
  const [selectedSource, setSelectedSource] = useState<string>('All');
  const [availableSources, setAvailableSources] = useState<string[]>([]);
  const [language, setLanguage] = useState<'all' | NewsLanguage>('all');
  const [dedupeEnabled, setDedupeEnabled] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [dayFilter, setDayFilter] = useState<'all' | 'Today' | 'Yesterday'>('all');
  const [feedVisibleCount, setFeedVisibleCount] = useState(40);
  const [headlinesVisibleCount, setHeadlinesVisibleCount] = useState(150);

  const [articles, setArticles] = useState<EnrichedArticle[]>([]);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [duplicatesRemoved, setDuplicatesRemoved] = useState(0);
  const [loadingFeed, setLoadingFeed] = useState(true);
  const [aiFetching, setAiFetching] = useState(false);

  const [briefings, setBriefings] = useState<DailyBriefing[]>([]);
  const [briefingBusy, setBriefingBusy] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<KeywordAlert[]>([]);
  const [newKeyword, setNewKeyword] = useState('');
  const [newEntityType, setNewEntityType] = useState<'politician' | 'party' | 'company' | 'industry'>('industry');

  const [folders, setFolders] = useState<ResearchFolder[]>([]);
  const [savedArticles, setSavedArticles] = useState<SavedArticleRecord[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [saveTargetFolder, setSaveTargetFolder] = useState<string>('');
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [offlinePreviewMode, setOfflinePreviewMode] = useState(false);

  const loadFeed = async (silent = false) => {
    if (!silent) setLoadingFeed(true);
    try {
      const qs = new URLSearchParams({
        category: selectedCategory,
        language,
        source: selectedSource,
        dedupe: String(dedupeEnabled),
        search: searchQuery,
        tzOffset: String(new Date().getTimezoneOffset()),
      });
      const res = await apiRequest<{
        articles: EnrichedArticle[];
        duplicatesRemoved: number;
        sources?: string[];
        categoryCounts?: Record<string, number>;
      }>(`/api/news?${qs}`);
      setArticles(res.articles);
      setDuplicatesRemoved(res.duplicatesRemoved);
      if (Array.isArray(res.sources)) {
        setAvailableSources(res.sources);
      }
      if (res.categoryCounts) {
        setCategoryCounts(res.categoryCounts);
      }
    } catch (err) {
      if (!navigator.onLine) {
        const cached = loadOfflineNewsCache();
        setArticles(cached.savedArticles.map((s) => s.offlineSnapshot));
      } else if (!silent) {
        onToast(err instanceof Error ? err.message : 'Unable to load newsroom feed.', 'error');
      }
    } finally {
      if (!silent) setLoadingFeed(false);
    }
  };

  const loadMeta = async () => {
    try {
      const [brfRes, alertRes, folderRes] = await Promise.all([
        apiRequest<{ briefings: DailyBriefing[] }>('/api/news/briefings'),
        apiRequest<{ alerts: KeywordAlert[] }>('/api/news/alerts'),
        apiRequest<{ folders: ResearchFolder[]; savedArticles: SavedArticleRecord[] }>('/api/news/folders'),
      ]);
      setBriefings(brfRes.briefings);
      setAlerts(alertRes.alerts);
      setFolders(folderRes.folders);
      setSavedArticles(folderRes.savedArticles);
      if (folderRes.folders.length > 0 && !saveTargetFolder) {
        setSaveTargetFolder(folderRes.folders[0].id);
      }
      persistOfflineNewsCache(folderRes.folders, folderRes.savedArticles);
    } catch {
      const cached = loadOfflineNewsCache();
      setFolders(cached.folders);
      setSavedArticles(cached.savedArticles);
    }
  };

  useEffect(() => {
    loadMeta();
  }, []);

  useEffect(() => {
    setFeedVisibleCount(40);
    setHeadlinesVisibleCount(150);
    loadFeed();
  }, [selectedCategory, selectedSource, language, dedupeEnabled]);

  useEffect(() => {
    setFeedVisibleCount(40);
    setHeadlinesVisibleCount(150);
  }, [dayFilter]);

  // Silent live refresh when the server's every-minute direct newspaper collector broadcasts new articles
  useEffect(() => {
    if (refreshTick > 0) {
      void loadFeed(true);
    }
  }, [refreshTick]);

  // Fallback 60-second background sync while viewing Newsroom
  useEffect(() => {
    const timer = setInterval(() => {
      if (navigator.onLine) {
        void loadFeed(true);
      }
    }, 60_000);
    return () => clearInterval(timer);
  }, [selectedCategory, selectedSource, language, dedupeEnabled, searchQuery]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    loadFeed();
  };

  const handleLiveAiFetch = async () => {
    setAiFetching(true);
    try {
      const res = await apiRequest<{ articles: NewsArticle[]; activePapers?: string[] }>('/api/news/ai-fetch', {
        method: 'POST',
        body: JSON.stringify({
          category: selectedCategory,
          language,
          source: selectedSource,
        }),
      });
      const paperCount = res.activePapers?.length || 0;
      onToast(
        paperCount > 0
          ? `Collected ${res.articles.length} live articles directly from ${paperCount} newspaper websites.`
          : `Collected ${res.articles.length} live articles directly from newspaper websites.`
      );
      await loadFeed();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Direct newspaper fetch failed.', 'error');
    } finally {
      setAiFetching(false);
    }
  };

  const handleGenerateBriefing = async (slot: 'morning_7am' | 'evening_7pm') => {
    setBriefingBusy(slot);
    const targetLang: NewsLanguage = language === 'ta' ? 'ta' : 'en';
    try {
      const res = await apiRequest<{ briefing: DailyBriefing }>('/api/news/briefings/generate', {
        method: 'POST',
        body: JSON.stringify({ slot, language: targetLang }),
      });
      setBriefings((prev) => [
        res.briefing,
        ...prev.filter((b) => !(b.slot === slot && b.language === targetLang)),
      ]);
      onToast(`Updated ${slot === 'morning_7am' ? '7:00 AM Morning Briefing' : '7:00 PM Evening Summary'}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Briefing generation failed.', 'error');
    } finally {
      setBriefingBusy(null);
    }
  };

  const handleAddAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKeyword.trim()) return;
    try {
      const res = await apiRequest<{ alert: KeywordAlert }>('/api/news/alerts', {
        method: 'POST',
        body: JSON.stringify({ keyword: newKeyword.trim(), entityType: newEntityType }),
      });
      setAlerts((prev) => [res.alert, ...prev]);
      setNewKeyword('');
      onToast(`Keyword alert added for "${res.alert.keyword}".`);
      await loadFeed();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to add keyword alert.', 'error');
    }
  };

  const handleDeleteAlert = async (id: string) => {
    try {
      await apiRequest(`/api/news/alerts/${id}`, { method: 'DELETE' });
      setAlerts((prev) => prev.filter((a) => a.id !== id));
      onToast('Keyword alert removed.');
      await loadFeed();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete alert.', 'error');
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      const res = await apiRequest<{ folder: ResearchFolder }>('/api/news/folders', {
        method: 'POST',
        body: JSON.stringify({ name: newFolderName.trim(), description: newFolderDesc.trim() }),
      });
      const updatedFolders = [res.folder, ...folders];
      setFolders(updatedFolders);
      setSaveTargetFolder(res.folder.id);
      setNewFolderName('');
      setNewFolderDesc('');
      persistOfflineNewsCache(updatedFolders, savedArticles);
      onToast(`Created research folder "${res.folder.name}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create folder.', 'error');
    }
  };

  const handleSaveArticle = async (article: NewsArticle) => {
    const folderId = saveTargetFolder || folders[0]?.id || 'fld-1';
    try {
      const res = await apiRequest<{ saved: SavedArticleRecord }>('/api/news/saved', {
        method: 'POST',
        body: JSON.stringify({ articleId: article.id, folderId }),
      });
      const nextSaved = [res.saved, ...savedArticles.filter((s) => s.id !== res.saved.id)];
      setSavedArticles(nextSaved);
      persistOfflineNewsCache(folders, nextSaved);
      onToast('Article saved to Research Folder & cached for Offline Reading.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save article.', 'error');
    }
  };

  const handleRemoveSaved = async (recordId: string) => {
    try {
      await apiRequest(`/api/news/saved/${recordId}`, { method: 'DELETE' });
      const nextSaved = savedArticles.filter((s) => s.id !== recordId);
      setSavedArticles(nextSaved);
      persistOfflineNewsCache(folders, nextSaved);
      onToast('Removed article from saved research library.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not remove saved article.', 'error');
    }
  };

  const recentArticles = useMemo(() => filterTodayAndYesterdayNews(articles), [articles]);
  const activeWindowLabel = useMemo(() => formatTwoDayWindowLabel(), [articles]);
  const todayCount = useMemo(
    () => recentArticles.filter((a) => getNewsDayLabel(a.publishedAt) === 'Today').length,
    [recentArticles]
  );
  const yesterdayCount = useMemo(
    () => recentArticles.filter((a) => getNewsDayLabel(a.publishedAt) === 'Yesterday').length,
    [recentArticles]
  );
  const visibleArticles = useMemo(() => {
    if (dayFilter === 'all') return recentArticles;
    return recentArticles.filter((a) => getNewsDayLabel(a.publishedAt) === dayFilter);
  }, [recentArticles, dayFilter]);
  const displayedFeedArticles = useMemo(
    () => visibleArticles.slice(0, feedVisibleCount),
    [visibleArticles, feedVisibleCount]
  );
  const displayedHeadlines = useMemo(
    () => visibleArticles.slice(0, headlinesVisibleCount),
    [visibleArticles, headlinesVisibleCount]
  );

  const savedArticleIds = useMemo(() => new Set(savedArticles.map((s) => s.articleId)), [savedArticles]);
  const activeCoverage = CATEGORIES.find((c) => c.id === selectedCategory)?.coverage || '';
  const visibleSaved = useMemo(() => {
    if (selectedFolderId === 'all') return savedArticles;
    return savedArticles.filter((s) => s.folderId === selectedFolderId);
  }, [savedArticles, selectedFolderId]);

  const morningBriefing = briefings.find((b) => b.slot === 'morning_7am') || briefings[0];
  const eveningBriefing = briefings.find((b) => b.slot === 'evening_7pm') || briefings[1];

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Editorial Broadsheet Masthead */}
      <section className="studio-card rounded-2xl p-6 sm:p-7 space-y-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-neutral-100 pb-3.5">
          <span className="text-xs font-semibold text-[#E10613]">Prosmack Intelligence — Newsroom</span>
          <span className="font-mono text-[11px] text-neutral-500 tabular-nums whitespace-nowrap">
            {activeWindowLabel}
          </span>
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950">
              Strategic Newsroom &amp; Daily Opportunities
            </h1>
            <p className="mt-1.5 text-sm leading-relaxed text-neutral-500">
              Segregated across TN Politics, India Politics, Geopolitics, Business, Economy &amp; Technology with automatic duplicate filtering.
            </p>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto rounded-xl border border-neutral-200/80 bg-[#F5F5F7] p-1 shrink-0">
            {(
              [
                ['feed', 'Intelligence Feed'],
                ['headlines', `Headlines (${recentArticles.length})`],
                ['briefings', '7 AM / 7 PM Briefings'],
                ['alerts', `Keyword Alerts (${alerts.length})`],
                ['library', `Research & Offline (${savedArticles.length})`],
              ] as Array<[NewsSubView, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSubView(id)}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  subView === id
                    ? 'bg-neutral-950 text-white shadow-xs'
                    : 'text-neutral-600 hover:bg-white/70 hover:text-neutral-950'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* SHARED CATEGORY DESK BAR + CONTROLS FOR INTELLIGENCE FEED & HEADLINES */}
      {(subView === 'feed' || subView === 'headlines') && (
        <div className="space-y-5">
          {/* Category Desk Bar (All 6 Accurately Segregated Desks) */}
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => {
                const active = selectedCategory === cat.id;
                const count = categoryCounts[cat.id];
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    className={`min-h-[38px] rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer tabular-nums ${
                      active
                        ? 'border-[#E10613] bg-[#E10613] text-white shadow-[0_2px_8px_rgba(225,6,19,0.2)]'
                        : 'border-neutral-200/90 bg-white text-neutral-700 hover:border-neutral-900 hover:text-neutral-950'
                    }`}
                  >
                    {cat.id}
                    {typeof count === 'number' ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-neutral-500">
              <p>
                Coverage: <span className="font-medium text-neutral-800">{activeCoverage}</span>
              </p>
              <p className="font-medium text-neutral-600 tabular-nums">
                Direct Newspapers · {todayCount} Today · {yesterdayCount} Yesterday
              </p>
            </div>
          </div>

          {/* Controls Toolbar: Language Feed, Newspaper Source, Duplicate Filter, Search, Live Direct Fetch */}
          <div className="studio-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              {/* Language Switcher */}
              <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white p-0.5">
                {(
                  [
                    ['all', 'All'],
                    ['en', 'English'],
                    ['ta', 'தமிழ்'],
                  ] as const
                ).map(([lang, lbl]) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      language === lang ? 'bg-neutral-950 text-white' : 'text-neutral-600 hover:text-neutral-950'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {/* Direct Newspaper Website Filter */}
              <select
                aria-label="Filter by newspaper website"
                value={selectedSource}
                onChange={(e) => setSelectedSource(e.target.value)}
                className="min-h-[36px] rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-neutral-900 focus:border-[#E10613] focus:outline-none cursor-pointer"
              >
                <option value="All">All Newspapers ({availableSources.length || 25})</option>
                {availableSources.map((paper) => (
                  <option key={paper} value={paper}>
                    {paper}
                  </option>
                ))}
              </select>

              {/* Duplicate Headline Filter Toggle */}
              <button
                type="button"
                title="Remove near-duplicate headlines across newspapers"
                onClick={() => setDedupeEnabled((v) => !v)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  dedupeEnabled
                    ? 'border-neutral-900 bg-white text-neutral-950'
                    : 'border-neutral-200 bg-white text-neutral-500'
                }`}
              >
                <Filter className="h-3.5 w-3.5 text-[#E10613]" />
                <span>
                  Dedupe: {dedupeEnabled ? (duplicatesRemoved > 0 ? `Active (${duplicatesRemoved})` : 'Active') : 'Off'}
                </span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              <form onSubmit={handleSearchSubmit} className="relative flex-1 sm:w-52 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input
                  type="search"
                  aria-label="Search newsroom headlines"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search headlines..."
                  className="w-full rounded-lg border border-neutral-300 bg-white py-2 pl-8 pr-3 text-xs text-neutral-900 focus:border-[#E10613] focus:outline-none"
                />
              </form>

              <button
                type="button"
                disabled={aiFetching || !isOnline}
                onClick={handleLiveAiFetch}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#E10613] px-3 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {aiFetching ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                <span>{aiFetching ? 'Collecting...' : 'Refresh All Newspapers'}</span>
              </button>
            </div>
          </div>

          {/* VIEW 1: MAIN INTELLIGENCE FEED */}
          {subView === 'feed' && (
            <div className="space-y-5">
              {/* Day Switcher + Save-to-folder selector strip */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-600">
                <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white p-0.5">
                  {(
                    [
                      ['all', `All (${recentArticles.length})`],
                      ['Today', `Today (${todayCount})`],
                      ['Yesterday', `Yesterday (${yesterdayCount})`],
                    ] as const
                  ).map(([dayKey, label]) => (
                    <button
                      key={dayKey}
                      type="button"
                      onClick={() => setDayFilter(dayKey)}
                      className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                        dayFilter === dayKey
                          ? 'bg-[#E10613] text-white'
                          : 'text-neutral-600 hover:text-neutral-950'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {folders.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span>Save to folder:</span>
                      <select
                        aria-label="Target research folder"
                        value={saveTargetFolder}
                        onChange={(e) => setSaveTargetFolder(e.target.value)}
                        className="rounded-md border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 focus:border-[#E10613] focus:outline-none"
                      >
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <span className="tabular-nums text-neutral-500">
                    Showing {displayedFeedArticles.length} of {visibleArticles.length} reports (newest first)
                  </span>
                </div>
              </div>

              {/* Articles List — Every Item Renders ALL 7 AI News Intelligence Fields */}
              {loadingFeed ? (
                <div className="space-y-4">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-56 animate-pulse rounded-2xl border border-neutral-200 bg-neutral-50" />
                  ))}
                </div>
              ) : visibleArticles.length === 0 ? (
                <div className="rounded-2xl border border-neutral-200 bg-neutral-50/50 p-10 text-center">
                  <p className="text-sm font-semibold text-neutral-900">
                    No Today or Yesterday newsroom items match your filters
                  </p>
                  <p className="mt-1 text-xs text-neutral-500">
                    Try switching language to All Languages or click Refresh All Newspapers to pull fresh reports.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {displayedFeedArticles.map((article, articleIdx) => {
                    const isSaved = savedArticleIds.has(article.id);
                    const isLead = articleIdx === 0;
                    const safeHref = sanitizeExternalUrl(article.originalUrl);
                    const dayLabel = getNewsDayLabel(article.publishedAt);
                    const pubDate = new Date(article.publishedAt);
                    const dateText = formatDateDDMMYYYY(pubDate);
                    const timeText = pubDate.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <article
                        key={article.id}
                        className={`studio-card rounded-2xl p-6 sm:p-7 transition-shadow hover:shadow-[0_6px_22px_rgba(10,10,14,0.06)] ${
                          article.isBreaking
                            ? 'border-[#E10613]/60 border-t-2 border-t-[#E10613]'
                            : isLead
                              ? 'border-t-2 border-t-[#E10613]'
                              : ''
                        }`}
                      >
                        {/* 2. Source, Publication Time & Quiet Inline Metadata */}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                          <div className="flex flex-wrap items-center gap-2">
                            {isLead && !article.isBreaking && (
                              <>
                                <span className="font-semibold text-[#E10613]">Lead Report</span>
                                <span aria-hidden="true">·</span>
                              </>
                            )}
                            {article.isBreaking && (
                              <span className="font-bold text-[#E10613]">Breaking</span>
                            )}
                            {article.isBreaking && <span aria-hidden="true">·</span>}
                            <span className="font-semibold text-neutral-900">{article.category}</span>
                            <span aria-hidden="true">·</span>
                            <span>{article.source}</span>
                            <span aria-hidden="true">·</span>
                            <time dateTime={article.publishedAt} className="tabular-nums">
                              <span className={dayLabel === 'Today' ? 'font-semibold text-[#E10613]' : 'font-semibold text-neutral-700'}>
                                {dayLabel || 'Recent'}
                              </span>
                              {' · '}
                              {dateText}
                              {' · '}
                              {timeText}
                            </time>
                            <span aria-hidden="true">·</span>
                            <span>{article.language === 'ta' ? 'தமிழ்' : 'English'}</span>
                            {article.matchedAlerts && article.matchedAlerts.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-[#E10613]">
                                  Alert Match: {article.matchedAlerts.join(', ')}
                                </span>
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveArticle(article)}
                              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                                isSaved
                                  ? 'border-neutral-900 bg-neutral-950 text-white'
                                  : 'border-neutral-200 bg-white text-neutral-700 hover:border-[#E10613] hover:text-[#E10613]'
                              }`}
                            >
                              {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                              <span>{isSaved ? 'Saved Offline' : 'Save'}</span>
                            </button>
                          </div>
                        </div>

                        {/* 1. Headline */}
                        <h3
                          className={`mt-3 font-display font-extrabold leading-snug tracking-tight text-neutral-950 ${
                            isLead ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'
                          }`}
                        >
                          {article.headline}
                        </h3>

                        {/* 3. 3-Line Summary */}
                        <div className="mt-4">
                          <p className="text-[11px] font-semibold text-neutral-400">3-Line Summary</p>
                          <ol className="mt-2 space-y-2 text-sm leading-relaxed text-neutral-800 max-w-4xl">
                            {article.threeLineSummary.slice(0, 3).map((line, i) => (
                              <li key={i} className="flex items-start gap-2.5">
                                <span className="font-mono text-xs font-bold text-[#E10613] mt-0.5 tabular-nums">
                                  0{i + 1}.
                                </span>
                                <span>{line}</span>
                              </li>
                            ))}
                          </ol>
                        </div>

                        {/* 4, 5, 6. Flattened Editorial Intelligence Triad (Zero Nested Cards) */}
                        <div className="mt-6 grid grid-cols-1 divide-y divide-neutral-200/80 rounded-xl bg-[#F8F8FA] md:grid-cols-3 md:divide-x md:divide-y-0">
                          <div className="p-4">
                            <p className="text-xs font-bold text-neutral-950">Why This News Matters</p>
                            <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">{article.whyItMatters}</p>
                          </div>
                          <div className="p-4 bg-[#FEF2F2]/45">
                            <p className="text-xs font-bold text-[#B5000E]">Potential Business Opportunity</p>
                            <p className="mt-1.5 text-xs leading-relaxed text-neutral-800">{article.businessOpportunity}</p>
                          </div>
                          <div className="p-4">
                            <p className="text-xs font-bold text-neutral-950">Political or Industry Implications</p>
                            <p className="mt-1.5 text-xs leading-relaxed text-neutral-600">
                              {article.politicalOrIndustryImplications}
                            </p>
                          </div>
                        </div>

                        {/* 7. Original Article Link */}
                        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-3.5 text-xs">
                          <span className="text-neutral-400">{article.tags.join(' · ')}</span>
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 font-semibold text-[#E10613] hover:text-[#B5000E]"
                          >
                            <Globe className="h-3.5 w-3.5" />
                            <span>Original Article ({article.source})</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </article>
                    );
                  })}
                  {visibleArticles.length > displayedFeedArticles.length && (
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setFeedVisibleCount((c) => c + 40)}
                        className="min-h-[40px] rounded-lg border border-neutral-300 bg-white px-4 py-2 text-xs font-semibold text-neutral-900 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer tabular-nums"
                      >
                        Load 40 More Reports ({visibleArticles.length - displayedFeedArticles.length} remaining)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFeedVisibleCount(visibleArticles.length)}
                        className="min-h-[40px] rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-2 text-xs font-semibold text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer tabular-nums"
                      >
                        Show All ({visibleArticles.length})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* VIEW 1B: DEDICATED HEADLINES-ONLY WIRE */}
          {subView === 'headlines' && (
            <section className="rounded-2xl border border-neutral-200 bg-white overflow-hidden">
              <div className="flex flex-col gap-3 border-b border-neutral-200 bg-neutral-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FEF2F2] text-[#E10613]">
                    <Newspaper className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="font-display text-base font-bold text-neutral-950">
                      Live Headlines Wire
                    </h3>
                    <p className="text-xs text-neutral-500 tabular-nums">
                      Headlines only · {activeWindowLabel} · Newest first
                    </p>
                  </div>
                </div>

                <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white p-0.5 self-start sm:self-auto">
                  {(
                    [
                      ['all', `All (${recentArticles.length})`],
                      ['Today', `Today (${todayCount})`],
                      ['Yesterday', `Yesterday (${yesterdayCount})`],
                    ] as const
                  ).map(([dayKey, label]) => (
                      <button
                        key={dayKey}
                        type="button"
                        onClick={() => setDayFilter(dayKey)}
                        className={`rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                          dayFilter === dayKey
                            ? 'bg-[#E10613] text-white'
                            : 'text-neutral-600 hover:text-neutral-950'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {loadingFeed ? (
                  <div className="divide-y divide-neutral-100">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <div key={n} className="h-16 animate-pulse bg-neutral-50/60" />
                    ))}
                  </div>
                ) : visibleArticles.length === 0 ? (
                  <div className="p-10 text-center">
                    <p className="text-sm font-semibold text-neutral-900">
                      No headlines available for this filter
                    </p>
                    <p className="mt-1 text-xs text-neutral-500">
                      Switch the day or category filter, or click Refresh All Newspapers for fresh updates.
                    </p>
                  </div>
                ) : (
                  <>
                    <ol className="divide-y divide-neutral-200/80">
                      {displayedHeadlines.map((article, idx) => {
                    const isSaved = savedArticleIds.has(article.id);
                    const safeHref = sanitizeExternalUrl(article.originalUrl);
                    const dayLabel = getNewsDayLabel(article.publishedAt);
                    const pubDate = new Date(article.publishedAt);
                    const dateText = formatDateDDMMYYYY(pubDate);
                    const timeText = pubDate.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <li
                        key={article.id}
                        className="group flex flex-col gap-2.5 px-5 py-3.5 transition-colors hover:bg-neutral-50/80 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <span className="mt-0.5 w-6 shrink-0 font-mono text-xs font-semibold text-neutral-400 tabular-nums">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-500">
                              <time dateTime={article.publishedAt} className="tabular-nums">
                                <span
                                  className={
                                    dayLabel === 'Today'
                                      ? 'font-bold text-[#E10613]'
                                      : 'font-semibold text-neutral-700'
                                  }
                                >
                                  {dayLabel || 'Recent'}
                                </span>
                                {' · '}
                                {dateText}
                                {' · '}
                                {timeText}
                              </time>
                              {article.isBreaking && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-bold text-[#E10613]">BREAKING</span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-neutral-800">{article.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{article.source}</span>
                              <span aria-hidden="true">·</span>
                              <span>{article.language === 'ta' ? 'தமிழ்' : 'EN'}</span>
                              {article.matchedAlerts && article.matchedAlerts.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-semibold text-[#E10613]">
                                    Alert: {article.matchedAlerts.join(', ')}
                                  </span>
                                </>
                              )}
                            </div>

                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 block font-display text-sm sm:text-[15px] font-bold leading-snug text-neutral-950 transition-colors hover:text-[#E10613]"
                            >
                              {article.headline}
                            </a>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
                          <button
                            type="button"
                            onClick={() => handleSaveArticle(article)}
                            aria-label={isSaved ? 'Saved offline' : 'Save headline'}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                              isSaved
                                ? 'border-neutral-900 bg-neutral-950 text-white'
                                : 'border-neutral-200 bg-white text-neutral-500 hover:border-[#E10613] hover:text-[#E10613]'
                            }`}
                          >
                            {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                          </button>
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open article from ${article.source}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 transition-colors hover:border-[#E10613] hover:text-[#E10613]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </li>
                      );
                    })}
                  </ol>
                  {visibleArticles.length > displayedHeadlines.length && (
                    <div className="flex flex-wrap items-center justify-center gap-3 border-t border-neutral-200 bg-neutral-50/50 px-5 py-4">
                      <button
                        type="button"
                        onClick={() => setHeadlinesVisibleCount((c) => c + 150)}
                        className="min-h-[38px] rounded-lg border border-neutral-300 bg-white px-4 py-1.5 text-xs font-semibold text-neutral-900 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer tabular-nums"
                      >
                        Load 150 More Headlines ({visibleArticles.length - displayedHeadlines.length} remaining)
                      </button>
                      <button
                        type="button"
                        onClick={() => setHeadlinesVisibleCount(visibleArticles.length)}
                        className="min-h-[38px] rounded-lg border border-neutral-200 bg-white px-4 py-1.5 text-xs font-semibold text-neutral-700 hover:text-neutral-950 transition-colors cursor-pointer tabular-nums"
                      >
                        Show All ({visibleArticles.length})
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      )}

      {/* VIEW 2: DAILY 7:00 AM MORNING BRIEFING & 7:00 PM EVENING SUMMARY */}
      {subView === 'briefings' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {[
            {
              slot: 'morning_7am' as const,
              label: 'Daily Morning Briefing · 7:00 AM',
              icon: Sun,
              briefing: morningBriefing,
            },
            {
              slot: 'evening_7pm' as const,
              label: 'Evening News Summary · 7:00 PM',
              icon: Moon,
              briefing: eveningBriefing,
            },
          ].map(({ slot, label, icon: SlotIcon, briefing }) => (
            <section key={slot} className="rounded-2xl border border-neutral-200 bg-white p-6 flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-3 border-b border-neutral-100 pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FEF2F2] text-[#E10613]">
                      <SlotIcon className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-[#E10613]">{label}</p>
                      <h3 className="font-display text-lg font-bold text-neutral-950">
                        {briefing?.title || label}
                      </h3>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={briefingBusy === slot || !isOnline}
                    onClick={() => handleGenerateBriefing(slot)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:border-[#E10613] hover:text-[#E10613] cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${briefingBusy === slot ? 'animate-spin' : ''}`} />
                    <span>{briefingBusy === slot ? 'Synthesizing...' : 'Refresh with AI'}</span>
                  </button>
                </div>

                {briefing ? (
                  <div className="mt-5 space-y-4">
                    <p className="text-sm leading-relaxed text-neutral-800">{briefing.executiveOverview}</p>
                    <div>
                      <p className="text-xs font-semibold text-neutral-500">Top Strategic Takeaways</p>
                      <ul className="mt-2 space-y-2 text-sm text-neutral-800">
                        {briefing.topTakeaways.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-2.5">
                            <span className="font-mono text-xs font-bold text-[#E10613] mt-0.5">0{idx + 1}.</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-xl border border-[#E10613]/20 bg-[#FEF2F2]/40 p-4">
                      <p className="text-xs font-semibold text-[#B5000E]">Opportunity Radar</p>
                      <p className="mt-1 text-xs leading-relaxed text-neutral-800">{briefing.opportunityRadar}</p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-neutral-500">No briefing generated yet for this slot.</p>
                )}
              </div>
              {briefing && (
                <p className="mt-5 border-t border-neutral-100 pt-3 text-[11px] text-neutral-400 tabular-nums">
                  Edition Date: {briefing.date} · Generated {new Date(briefing.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </p>
              )}
            </section>
          ))}
        </div>
      )}

      {/* VIEW 3: KEYWORD ALERTS (POLITICIANS, PARTIES, COMPANIES, INDUSTRIES) */}
      {subView === 'alerts' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="lg:col-span-5 rounded-2xl border border-neutral-200 bg-white p-6">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#E10613]" />
              <h3 className="font-display text-base font-bold text-neutral-950">Create Keyword Alert</h3>
            </div>
            <p className="mt-1 text-xs text-neutral-600">
              Track politicians, political parties, companies, or industries in English or Tamil. Matching stories are automatically flagged across the Newsroom.
            </p>
            <form onSubmit={handleAddAlert} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="kw-input" className="block text-xs font-semibold text-neutral-800">
                  Keyword or Name (English or தமிழ்)
                </label>
                <input
                  id="kw-input"
                  type="text"
                  required
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                  placeholder="e.g., RBI, Chennai, Semiconductor, தமிழ்நாடு"
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="kw-type" className="block text-xs font-semibold text-neutral-800">
                  Tracked Entity Type
                </label>
                <select
                  id="kw-type"
                  value={newEntityType}
                  onChange={(e) =>
                    setNewEntityType(e.target.value as 'politician' | 'party' | 'company' | 'industry')
                  }
                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                >
                  <option value="politician">Politician</option>
                  <option value="party">Political Party</option>
                  <option value="company">Company / Startup</option>
                  <option value="industry">Industry / Policy</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full min-h-[42px] rounded-lg bg-[#E10613] py-2.5 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
              >
                Add Keyword Alert
              </button>
            </form>
          </section>

          <section className="lg:col-span-7 rounded-2xl border border-neutral-200 bg-white p-6">
            <h3 className="font-display text-base font-bold text-neutral-950">Active Keyword Watchlist</h3>
            <div className="mt-4 divide-y divide-neutral-100">
              {alerts.length === 0 ? (
                <p className="text-xs text-neutral-500">No keyword alerts configured yet.</p>
              ) : (
                alerts.map((alert) => (
                  <div key={alert.id} className="flex items-center justify-between py-3">
                    <div>
                      <p className="text-sm font-semibold text-neutral-950">{alert.keyword}</p>
                      <p className="text-xs text-neutral-500">
                        Category: {alert.entityType.charAt(0).toUpperCase() + alert.entityType.slice(1)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteAlert(alert.id)}
                      aria-label={`Remove alert ${alert.keyword}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-[#E10613] cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* VIEW 4: RESEARCH FOLDERS & OFFLINE READING LIBRARY */}
      {subView === 'library' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <aside className="lg:col-span-4 space-y-5">
            <section className="rounded-2xl border border-neutral-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-neutral-950">Research Folders</h3>
                <button
                  type="button"
                  onClick={() => setOfflinePreviewMode((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                    offlinePreviewMode
                      ? 'border-neutral-950 bg-neutral-950 text-white'
                      : 'border-neutral-200 text-neutral-600'
                  }`}
                >
                  <WifiOff className="h-3 w-3" />
                  <span>{offlinePreviewMode ? 'Offline Reader Active' : 'Offline Reader'}</span>
                </button>
              </div>
              <div className="mt-3 space-y-1">
                <button
                  type="button"
                  onClick={() => setSelectedFolderId('all')}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    selectedFolderId === 'all' ? 'bg-[#FEF2F2] text-[#E10613]' : 'text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  <span>All Saved Offline Articles</span>
                  <span className="font-mono tabular-nums">{savedArticles.length}</span>
                </button>
                {folders.map((folder) => {
                  const count = savedArticles.filter((s) => s.folderId === folder.id).length;
                  return (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setSelectedFolderId(folder.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        selectedFolderId === folder.id
                          ? 'bg-[#FEF2F2] text-[#E10613]'
                          : 'text-neutral-700 hover:bg-neutral-50'
                      }`}
                    >
                      <span className="truncate pr-2">{folder.name}</span>
                      <span className="font-mono tabular-nums">{count}</span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleCreateFolder} className="mt-5 space-y-2.5 border-t border-neutral-100 pt-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900">
                  <FolderPlus className="h-3.5 w-3.5 text-[#E10613]" />
                  <span>New Research Folder</span>
                </div>
                <input
                  type="text"
                  required
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name (e.g., Budget 2027)"
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs focus:border-[#E10613] focus:outline-none"
                />
                <input
                  type="text"
                  value={newFolderDesc}
                  onChange={(e) => setNewFolderDesc(e.target.value)}
                  placeholder="Short research focus"
                  className="w-full rounded-lg border border-neutral-300 px-3 py-2 text-xs focus:border-[#E10613] focus:outline-none"
                />
                <button
                  type="submit"
                  className="w-full min-h-[38px] rounded-lg bg-neutral-950 py-2 text-xs font-semibold text-white hover:bg-neutral-800 cursor-pointer"
                >
                  Create Folder
                </button>
              </form>
            </section>
          </aside>

          <section className="lg:col-span-8 space-y-4">
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-xs text-neutral-700">
              <span className="font-semibold text-neutral-950">Offline Reading Ready: </span>
              All saved intelligence articles are automatically mirrored to your device cache for zero-connectivity reading on iOS, Android, and web.
            </div>

            {visibleSaved.length === 0 ? (
              <div className="rounded-2xl border border-neutral-200 bg-white p-10 text-center">
                <p className="text-sm font-semibold text-neutral-900">No saved articles in this folder</p>
                <p className="mt-1 text-xs text-neutral-500">
                  Click Save on any intelligence brief in the Newsroom Feed to store it for offline reading.
                </p>
              </div>
            ) : (
              visibleSaved.map((record) => {
                const art = record.offlineSnapshot;
                return (
                  <article key={record.id} className="rounded-2xl border border-neutral-200 bg-white p-5">
                    <div className="flex items-center justify-between gap-2 text-xs text-neutral-500">
                      <span>
                        {art.category} · {art.source} · Cached Offline
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveSaved(record.id)}
                        className="text-xs font-semibold text-neutral-500 hover:text-[#E10613] cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                    <h4 className="mt-2 font-display text-base font-bold text-neutral-950">{art.headline}</h4>
                    <ul className="mt-2.5 space-y-1 text-xs leading-relaxed text-neutral-700">
                      {art.threeLineSummary.map((s, i) => (
                        <li key={i}>
                          <span className="font-mono font-semibold text-[#E10613]">0{i + 1}. </span>
                          {s}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 grid grid-cols-1 gap-2 border-t border-neutral-100 pt-3 sm:grid-cols-2 text-xs">
                      <p className="text-neutral-700">
                        <strong className="text-neutral-950">Why it matters: </strong>
                        {art.whyItMatters}
                      </p>
                      <p className="text-neutral-700">
                        <strong className="text-[#B5000E]">Opportunity: </strong>
                        {art.businessOpportunity}
                      </p>
                    </div>
                  </article>
                );
              })
            )}
          </section>
        </div>
      )}
    </div>
  );
};
