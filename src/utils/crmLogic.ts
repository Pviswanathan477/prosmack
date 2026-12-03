import {
  AttendanceLog,
  EmployeePerformanceMetric,
  KeywordAlert,
  MonthlyAnalyticsSummary,
  NewsArticle,
  ReviewDecision,
  TaskItem,
  TaskStatus,
  UserAccount,
  UserRole,
} from '../types.js';

export interface DurationResult {
  hours: number;
  days: number;
  formatted: string;
}

/**
 * Calculates task completion duration in hours and days between assignment and completion/submission.
 */
export function calculateTaskDuration(assignedAt: string, endAt?: string): DurationResult {
  const startMs = Date.parse(assignedAt);
  const endMs = endAt ? Date.parse(endAt) : Date.now();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    return { hours: 0, days: 0, formatted: '0.0 hrs (0.0 d)' };
  }
  const diffHours = (endMs - startMs) / (1000 * 60 * 60);
  const hours = Math.round(diffHours * 10) / 10;
  const days = Math.round((diffHours / 24) * 100) / 100;

  if (diffHours >= 24) {
    const wholeDays = Math.floor(diffHours / 24);
    const remHours = Math.round(diffHours % 24);
    return {
      hours,
      days,
      formatted: `${wholeDays}d ${remHours}h (${hours.toFixed(1)} hrs)`,
    };
  }
  return {
    hours,
    days,
    formatted: `${hours.toFixed(1)} hrs (${days.toFixed(2)} d)`,
  };
}

/**
 * Computes per-employee and monthly summary CRM performance analytics.
 */
export function computeMonthlyAnalytics(
  users: UserAccount[],
  tasks: TaskItem[],
  attendanceLogs: AttendanceLog[],
  monthLabel = 'Current Month'
): MonthlyAnalyticsSummary {
  const employees = users.filter((u) => u.role === UserRole.EMPLOYEE);

  const employeePerformance: EmployeePerformanceMetric[] = employees.map((emp) => {
    const empTasks = tasks.filter((t) => t.assignedToId === emp.id);
    const approved = empTasks.filter((t) => t.status === TaskStatus.APPROVED || t.reviewDecision === ReviewDecision.APPROVED);
    const corrections = empTasks.filter(
      (t) => t.status === TaskStatus.CORRECTION_REQUESTED || t.reviewDecision === ReviewDecision.CORRECTION
    );
    const trashed = empTasks.filter((t) => t.status === TaskStatus.TRASHED || t.reviewDecision === ReviewDecision.TRASH);
    const inProgress = empTasks.filter(
      (t) =>
        t.status === TaskStatus.ASSIGNED ||
        t.status === TaskStatus.IN_PROGRESS ||
        t.status === TaskStatus.SUBMITTED ||
        t.status === TaskStatus.RESUBMITTED
    );

    const finishedTasks = empTasks.filter((t) => t.completedAt || t.submittedAt);
    const totalHours = finishedTasks.reduce((acc, task) => {
      const dur = calculateTaskDuration(task.assignedAt, task.completedAt || task.submittedAt);
      return acc + dur.hours;
    }, 0);

    const avgCompletionHours = finishedTasks.length > 0 ? Math.round((totalHours / finishedTasks.length) * 10) / 10 : 0;
    const avgCompletionDays = Math.round((avgCompletionHours / 24) * 100) / 100;

    const avgProgressPercent =
      empTasks.length > 0
        ? Math.round(empTasks.reduce((sum, t) => sum + t.progressPercent, 0) / empTasks.length)
        : 0;

    const empLogs = attendanceLogs.filter((l) => l.userId === emp.id);
    const totalLoggedMinutes = empLogs.reduce((sum, l) => sum + Math.max(0, l.durationMinutes), 0);
    const totalLoggedHours = Math.round((totalLoggedMinutes / 60) * 10) / 10;

    const onTimeFinished = finishedTasks.filter((t) => {
      const finishMs = Date.parse(t.completedAt || t.submittedAt || '');
      const dueMs = Date.parse(t.dueDate);
      return !Number.isNaN(finishMs) && !Number.isNaN(dueMs) && finishMs <= dueMs + 24 * 60 * 60 * 1000;
    });
    const onTimeRatePercent =
      finishedTasks.length > 0 ? Math.round((onTimeFinished.length / finishedTasks.length) * 100) : 100;

    return {
      userId: emp.id,
      userName: emp.name,
      department: emp.department,
      totalAssigned: empTasks.length,
      approvedCount: approved.length,
      correctionCount: corrections.length,
      trashedCount: trashed.length,
      inProgressCount: inProgress.length,
      avgCompletionHours,
      avgCompletionDays,
      avgProgressPercent,
      totalLoggedHours,
      onTimeRatePercent,
    };
  });

  const finishedAll = tasks.filter((t) => t.completedAt || t.submittedAt);
  const overallAvgHours =
    finishedAll.length > 0
      ? Math.round(
          (finishedAll.reduce((acc, t) => acc + calculateTaskDuration(t.assignedAt, t.completedAt || t.submittedAt).hours, 0) /
            finishedAll.length) *
            10
        ) / 10
      : 0;

  const approvedTasks = tasks.filter((t) => t.status === TaskStatus.APPROVED).length;
  const correctionTasks = tasks.filter((t) => t.status === TaskStatus.CORRECTION_REQUESTED).length;
  const trashedTasks = tasks.filter((t) => t.status === TaskStatus.TRASHED).length;
  const pendingReviewTasks = tasks.filter(
    (t) => t.status === TaskStatus.SUBMITTED || t.status === TaskStatus.RESUBMITTED
  ).length;

  const buckets = [
    { week: 'Week 1', assigned: 0, approved: 0, corrections: 0 },
    { week: 'Week 2', assigned: 0, approved: 0, corrections: 0 },
    { week: 'Week 3', assigned: 0, approved: 0, corrections: 0 },
    { week: 'Week 4', assigned: 0, approved: 0, corrections: 0 },
  ];

  tasks.forEach((task, idx) => {
    const day = new Date(task.assignedAt).getDate();
    const bucketIdx = Number.isNaN(day) ? idx % 4 : Math.min(3, Math.floor((day - 1) / 8));
    buckets[bucketIdx].assigned += 1;
    if (task.status === TaskStatus.APPROVED) buckets[bucketIdx].approved += 1;
    if (task.status === TaskStatus.CORRECTION_REQUESTED || task.reviewDecision === ReviewDecision.CORRECTION) {
      buckets[bucketIdx].corrections += 1;
    }
  });

  return {
    monthLabel,
    totalTasks: tasks.length,
    approvedTasks,
    correctionTasks,
    trashedTasks,
    pendingReviewTasks,
    avgCompletionHours: overallAvgHours,
    avgCompletionDays: Math.round((overallAvgHours / 24) * 100) / 100,
    employeePerformance,
    weeklyThroughput: buckets,
  };
}

/**
 * Checks whether the current local time is in the post-12:00 PM daily progress reporting window.
 */
export function evaluateNoonReportWindow(now: Date = new Date()): {
  isAfterNoon: boolean;
  label: string;
} {
  const hour = now.getHours();
  if (hour >= 12) {
    return {
      isAfterNoon: true,
      label: 'Post-12:00 PM Daily Progress Window Open',
    };
  }
  return {
    isAfterNoon: false,
    label: 'Scheduled for 12:00 PM+ (Early Entry Enabled)',
  };
}

const EN_STOP_WORDS = new Set([
  'the', 'a', 'an', 'in', 'on', 'of', 'for', 'to', 'and', 'with', 'by', 'at', 'as', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'from', 'that', 'this', 'these', 'those', 'it', 'its',
  'his', 'her', 'their', 'our', 'your', 'will', 'would', 'could', 'should', 'may', 'might',
  'can', 'has', 'have', 'had', 'not', 'but', 'or', 'if', 'into', 'over', 'after', 'before',
  'about', 'amid', 'says', 'said', 'say', 'tells', 'told', 'asks', 'asked', 'calls', 'new',
  'news', 'live', 'updates', 'update', 'watch', 'video', 'breaking', 'latest', 'explained',
  'highlights', 'today', 'yesterday', 'report', 'reports', 'here', 'what', 'why', 'how',
]);

const TA_STOP_WORDS = new Set([
  'செய்தி', 'தகவல்', 'அறிவிப்பு', 'என்று', 'என', 'மற்றும்', 'இந்த', 'அந்த', 'உள்ள', 'செய்தார்',
  'கூறினார்', 'தெரிவித்தார்', 'பற்றி', 'மீது', 'கீழ்', 'இன்று', 'நாளை', 'நேற்று', 'வரும்',
  'கொண்ட', 'என்ற', 'ஆகும்', 'உள்ளது', 'செய்ய', 'வேண்டும்', 'அவர்', 'அவர்கள்', 'இருந்து',
  'முதல்', 'வரை', 'மிக', 'பெரும்', 'புதிய', 'முக்கிய', 'அதிரடி', 'லைவ்', 'வீடியோ',
]);

const DISTINCTIVE_ENTITIES = new Set([
  'stalin', 'edappadi', 'palaniswami', 'vijay', 'tvk', 'annamalai', 'seeman', 'udhayanidhi',
  'thirumavalavan', 'anbumani', 'ramadoss', 'vaiko', 'dhinakaran', 'panneerselvam', 'kanimozhi',
  'senthil', 'velmurugan', 'premalatha', 'selvaperunthagai', 'nainar',
  'modi', 'shah', 'rahul', 'kharge', 'sitharaman', 'jaishankar', 'rajnath', 'gadkari', 'tharoor',
  'yogi', 'mamata', 'kejriwal', 'nitish', 'naidu', 'pawan', 'jagan', 'revanth', 'siddaramaiah',
  'shivakumar', 'pinarayi', 'fadnavis', 'shinde', 'pawar', 'akhilesh', 'kishor', 'owaisi',
  'trump', 'putin', 'jinping', 'zelenskyy', 'netanyahu', 'starmer', 'macron', 'yunus',
  'adani', 'ambani', 'tata', 'reliance', 'infosys', 'wipro', 'nvidia', 'openai', 'apple',
  'google', 'microsoft', 'meta', 'tesla', 'isro', 'rbi', 'sensex', 'nifty', 'sebi',
  'ஸ்டாலின்', 'எடப்பாடி', 'பழனிசாமி', 'விஜய்', 'தவெக', 'அண்ணாமலை', 'சீமான்', 'உதயநிதி',
  'திருமாவளவன்', 'அன்புமணி', 'ராமதாஸ்', 'வைகோ', 'கனிமொழி', 'வேல்முருகன்', 'சண்முகம்',
  'திமுக', 'அதிமுக', 'பாஜக', 'காங்கிரஸ்', 'மறுவரையறை', 'மறுசீரமைப்பு', 'delimitation',
  'மோடி', 'அமித்ஷா', 'ராகுல்', 'டிரம்ப்', 'புதின்', 'அதானி', 'அம்பானி', 'இஸ்ரோ', 'சென்செக்ஸ்', 'நிஃப்டி',
]);

function cleanHeadlineText(raw: string): string {
  return raw
    .replace(/\s*[|–—-]\s*(The Hindu|Times of India|Hindustan Times|Livemint|NDTV|Vikatan|Dinamani|Dinakaran|Daily Thanthi|Maalaimalar|Hindu Tamil|News18|ABP Nadu|Deccan Chronicle|BBC|Al Jazeera).*$/i, '')
    .replace(/^(BREAKING|LIVE|WATCH|VIDEO|EXPLAINED|OPINION|ANALYSIS|JUST IN)\s*[:|-]\s*/i, '')
    .replace(/[`'"“”‘’]/g, ' ')
    .trim();
}

function normalizeToken(raw: string): string {
  let w = raw.toLowerCase();
  // Common English synonyms & shorthand normalization
  if (w === 'cm') return 'chiefminister';
  if (w === 'pm') return 'primeminister';
  if (w === 'govt' || w === 'gov') return 'government';
  if (w === 'tn') return 'tamilnadu';
  if (w === 'cr' || w === 'crores') return 'crore';
  if (w === 'rs' || w === 'inr') return 'rupees';
  if (w === 'eps') return 'edappadi';
  if (w === 'ops') return 'panneerselvam';

  // Common Tamil synonyms & agglutinative suffix stripping
  if (/[\u0B80-\u0BFF]/.test(w)) {
    if (w.startsWith('தமிழக') || w.startsWith('தமிழ்நாட்')) return 'தமிழ்நாடு';
    if (w.startsWith('முதல்அமைச்சர்') || w.startsWith('முதலமைச்சர்')) return 'முதல்வர்';
    if (w.startsWith('ஸ்டாலின')) return 'ஸ்டாலின்';
    if (w.startsWith('எடப்பாடிய')) return 'எடப்பாடி';
    if (w.startsWith('திமுக')) return 'திமுக';
    if (w.startsWith('அதிமுக')) return 'அதிமுக';
    if (w.startsWith('பாஜக')) return 'பாஜக';
    if (w.startsWith('காங்கிரஸ')) return 'காங்கிரஸ்';
    if (w.startsWith('தவெக')) return 'தவெக';
    if (w.startsWith('சென்னைய')) return 'சென்னை';
    if (w.startsWith('மோடிய')) return 'மோடி';
    if (w.startsWith('டிரம்ப')) return 'டிரம்ப்';
    if (w.startsWith('விஜய')) return 'விஜய்';
    // Strip common Tamil case endings on longer words
    if (w.length > 5) {
      w = w.replace(/(இல்|யில்|வில்|க்கு|யை|வை|ஐ|ஆல்|உடன்|இன்|கள்|இடம்|ஆக)$/, '');
    }
    return w;
  }

  // Light English stemming for plurals & participles
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w;
}

/**
 * Normalizes headline text into significant stemmed tokens for duplicate headline detection.
 */
function tokenizeHeadline(text: string): Set<string> {
  const cleaned = cleanHeadlineText(text)
    .replace(/தமிழ்\s*நாடு/g, 'தமிழ்நாடு')
    .replace(/முதல்-அமைச்சர்/g, 'முதல்வர்')
    .replace(/அமித்\s+ஷா/g, 'அமித்ஷா')
    .replace(/tamil\s+nadu/gi, 'tamilnadu')
    .replace(/chief\s+minister/gi, 'chiefminister')
    .replace(/prime\s+minister/gi, 'primeminister');

  const rawTokens = cleaned
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map(normalizeToken)
    .filter((w) => w.length > 2 && !EN_STOP_WORDS.has(w) && !TA_STOP_WORDS.has(w));
  return new Set(rawTokens);
}

function buildCharNgrams(text: string, n = 4): Set<string> {
  const compact = cleanHeadlineText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
  const grams = new Set<string>();
  if (compact.length < n) {
    if (compact.length > 0) grams.add(compact);
    return grams;
  }
  for (let i = 0; i <= compact.length - n; i++) {
    grams.add(compact.slice(i, i + n));
  }
  return grams;
}

function canonicalizeArticleUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.hostname.replace(/^www\./, '').toLowerCase()}${parsed.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

/**
 * Aggressively and accurately removes duplicate news across all 25 English & Tamil newspapers.
 * Checks canonical URLs, stemmed token Jaccard (>= 0.42), overlap containment (>= 0.60),
 * Tamil 4-gram Dice similarity (>= 0.52), and shared named-entity + content-stem overlap.
 */
export function filterDuplicateHeadlines(
  articles: NewsArticle[],
  threshold = 0.42
): { unique: NewsArticle[]; removedCount: number } {
  const unique: NewsArticle[] = [];
  const tokenSets: Set<string>[] = [];
  const ngramSets: Array<Set<string> | null> = [];
  const entitySets: Set<string>[] = [];
  const tokenIndex = new Map<string, number[]>();
  const seenCanonicalUrls = new Set<string>();
  let removedCount = 0;

  for (const article of articles) {
    const canonUrl = canonicalizeArticleUrl(article.originalUrl);
    if (canonUrl && seenCanonicalUrls.has(canonUrl)) {
      removedCount++;
      continue;
    }

    const tokens = tokenizeHeadline(article.headline);
    const hasTamil = /[\u0B80-\u0BFF]/.test(article.headline);
    const ngrams = hasTamil ? buildCharNgrams(article.headline, 4) : null;
    const entities = new Set<string>();
    for (const t of tokens) {
      if (DISTINCTIVE_ENTITIES.has(t)) entities.add(t);
    }

    let isDuplicate = false;

    if (tokens.size > 0) {
      const candidateIndices = new Set<number>();
      for (const t of tokens) {
        const list = tokenIndex.get(t);
        if (list) {
          for (const idx of list) candidateIndices.add(idx);
        }
      }

      for (const idx of candidateIndices) {
        const existingSet = tokenSets[idx];
        let intersection = 0;
        let sharedNumbers = 0;
        for (const t of tokens) {
          if (existingSet.has(t)) {
            intersection++;
            if (/^\d{2,}$/.test(t)) sharedNumbers++;
          }
        }
        const union = tokens.size + existingSet.size - intersection;
        const jaccard = union > 0 ? intersection / union : 0;
        const minSize = Math.min(tokens.size, existingSet.size);
        const overlap = minSize > 0 ? intersection / minSize : 0;

        if (
          jaccard >= threshold ||
          (intersection >= 3 && overlap >= 0.58) ||
          (intersection >= 4 && overlap >= 0.5)
        ) {
          isDuplicate = true;
          break;
        }

        // Entity + content overlap: same politician/company + >=2 other shared content stems (or a shared multi-digit number)
        if (entities.size > 0 && entitySets[idx].size > 0) {
          let sharedEntities = 0;
          for (const e of entities) {
            if (entitySets[idx].has(e)) sharedEntities++;
          }
          if (sharedEntities >= 1 && (intersection >= sharedEntities + 2 || (sharedNumbers >= 1 && intersection >= sharedEntities + 1))) {
            isDuplicate = true;
            break;
          }
        }

        // Tamil morphological 4-gram Dice check catches inflected Tamil duplicates (e.g., சென்னையில் vs சென்னைக்கு)
        if (ngrams && ngramSets[idx] && intersection >= 1) {
          const existingNgrams = ngramSets[idx]!;
          let gramInter = 0;
          for (const g of ngrams) {
            if (existingNgrams.has(g)) gramInter++;
          }
          const dice = (2 * gramInter) / (ngrams.size + existingNgrams.size);
          if (dice >= 0.52) {
            isDuplicate = true;
            break;
          }
        }
      }
    }

    if (isDuplicate) {
      removedCount++;
    } else {
      const newIdx = unique.length;
      if (canonUrl) seenCanonicalUrls.add(canonUrl);
      unique.push(article);
      tokenSets.push(tokens);
      ngramSets.push(ngrams);
      entitySets.push(entities);
      for (const t of tokens) {
        let list = tokenIndex.get(t);
        if (!list) {
          list = [];
          tokenIndex.set(t, list);
        }
        list.push(newIdx);
      }
    }
  }

  return { unique, removedCount };
}

function getLocalDayBoundariesMs(
  now: Date = new Date(),
  tzOffsetMinutes?: number
): { startOfYesterday: number; startOfToday: number; endOfToday: number } {
  if (typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes)) {
    // JS getTimezoneOffset() = UTC_minutes - local_minutes (e.g. IST UTC+5:30 => -330)
    const offsetMs = tzOffsetMinutes * 60 * 1000;
    const clientWall = new Date(now.getTime() - offsetMs);
    const y = clientWall.getUTCFullYear();
    const m = clientWall.getUTCMonth();
    const d = clientWall.getUTCDate();
    return {
      startOfYesterday: Date.UTC(y, m, d - 1, 0, 0, 0, 0) + offsetMs,
      startOfToday: Date.UTC(y, m, d, 0, 0, 0, 0) + offsetMs,
      endOfToday: Date.UTC(y, m, d, 23, 59, 59, 999) + offsetMs,
    };
  }
  return {
    startOfYesterday: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0).getTime(),
    startOfToday: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime(),
    endOfToday: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime(),
  };
}

/**
 * Returns the local start-of-day timestamp (00:00:00.000 / 12:00 AM) for the previous calendar day (Yesterday).
 */
export function getStartOfPreviousDayMs(now: Date = new Date(), tzOffsetMinutes?: number): number {
  return getLocalDayBoundariesMs(now, tzOffsetMinutes).startOfYesterday;
}

/**
 * Returns the local end-of-day timestamp (23:59:59.999 / 11:59 PM) for Today.
 */
export function getEndOfTodayMs(now: Date = new Date(), tzOffsetMinutes?: number): number {
  return getLocalDayBoundariesMs(now, tzOffsetMinutes).endOfToday;
}

/**
 * Formats a Date as DD-MM-YYYY (e.g. 29-11-2026).
 */
export function formatDateDDMMYYYY(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Returns the exact active 2-day window label, e.g. "29-11-2026 12:00 AM – 30-11-2026 11:59 PM".
 */
export function formatTwoDayWindowLabel(now: Date = new Date()): string {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return `${formatDateDDMMYYYY(yesterday)} 12:00 AM – ${formatDateDDMMYYYY(now)} 11:59 PM`;
}

/**
 * Returns true when publishedAt falls inside the UTC server's timezone-safe storage window
 * (previous day 00:00 UTC minus 14 hours through now + 15 minutes) so users in any timezone
 * (e.g. IST UTC+5:30) never lose early-morning Yesterday (12:00 AM–5:30 AM) articles.
 */
export function isWithinTwoDayStorageWindow(publishedAt: string, now: Date = new Date()): boolean {
  const ts = Date.parse(publishedAt);
  if (Number.isNaN(ts)) return false;
  const startOfYesterday = getStartOfPreviousDayMs(now);
  const cushionMs = 14 * 60 * 60 * 1000;
  const maxAllowed = now.getTime() + 15 * 60 * 1000;
  return ts >= startOfYesterday - cushionMs && ts <= maxAllowed;
}

/**
 * Returns true strictly when publishedAt falls between Previous Day 12:00 AM (00:00:00)
 * and Today 11:59 PM (23:59:59) in the active timezone, preventing future-dated or 2+ day old items.
 */
export function isTodayOrYesterday(
  publishedAt: string,
  now: Date = new Date(),
  tzOffsetMinutes?: number
): boolean {
  const ts = Date.parse(publishedAt);
  if (Number.isNaN(ts)) return false;
  const { startOfYesterday, endOfToday } = getLocalDayBoundariesMs(now, tzOffsetMinutes);
  const maxAllowed = Math.min(endOfToday, now.getTime() + 15 * 60 * 1000);
  return ts >= startOfYesterday && ts <= maxAllowed;
}

/**
 * Returns 'Today' or 'Yesterday' for recent news articles, or null if older/invalid.
 */
export function getNewsDayLabel(
  publishedAt: string,
  now: Date = new Date(),
  tzOffsetMinutes?: number
): 'Today' | 'Yesterday' | null {
  const ts = Date.parse(publishedAt);
  if (Number.isNaN(ts)) return null;
  const { startOfYesterday, startOfToday, endOfToday } = getLocalDayBoundariesMs(now, tzOffsetMinutes);
  const maxAllowed = Math.min(endOfToday, now.getTime() + 15 * 60 * 1000);
  if (ts >= startOfToday && ts <= maxAllowed) return 'Today';
  if (ts >= startOfYesterday && ts < startOfToday) return 'Yesterday';
  return null;
}

/**
 * Keeps only articles published between Previous Day 12:00 AM and Today 11:59 PM,
 * sorted strictly newest-first -> oldest-last.
 */
export function filterTodayAndYesterdayNews<T extends { publishedAt: string }>(
  articles: T[],
  now: Date = new Date(),
  tzOffsetMinutes?: number
): T[] {
  return articles
    .filter((article) => isTodayOrYesterday(article.publishedAt, now, tzOffsetMinutes))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

/**
 * Returns the list of keyword alerts that match a given news article.
 */
export function matchKeywordAlerts(article: NewsArticle, alerts: KeywordAlert[]): KeywordAlert[] {
  if (!alerts.length) return [];
  const haystack = [
    article.headline,
    article.source,
    article.category,
    article.threeLineSummary.join(' '),
    article.whyItMatters,
    article.businessOpportunity,
    article.politicalOrIndustryImplications,
    article.tags.join(' '),
  ]
    .join(' ')
    .toLowerCase();

  return alerts.filter((alert) => {
    const kw = alert.keyword.trim().toLowerCase();
    return kw.length > 0 && haystack.includes(kw);
  });
}

/**
 * Validates external URLs to allow only safe http: and https: protocols.
 */
export function sanitizeExternalUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

/**
 * Escapes CSV cell values safely, preventing spreadsheet formula injection.
 */
function escapeCsvCell(value: string | number): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates an exportable CSV string for tasks and employee performance.
 */
export function generateCrmCsvReport(tasks: TaskItem[], performance: EmployeePerformanceMetric[]): string {
  const lines: string[] = [];
  lines.push('PROSMACK OFFICE CRM - TASK & PERFORMANCE REPORT');
  lines.push(
    [
      'Task ID',
      'Title',
      'Client/Project',
      'Assigned To',
      'Status',
      'Progress %',
      'Review Decision',
      'Assigned At',
      'Due Date',
      'Duration (Hours)',
      'Duration (Days)',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const t of tasks) {
    const dur = calculateTaskDuration(t.assignedAt, t.completedAt || t.submittedAt);
    lines.push(
      [
        t.id,
        t.title,
        t.clientOrProject,
        t.assignedToName,
        t.status,
        t.progressPercent,
        t.reviewDecision || 'pending',
        t.assignedAt,
        t.dueDate,
        dur.hours,
        dur.days,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push('EMPLOYEE PERFORMANCE SUMMARY');
  lines.push(
    [
      'Employee',
      'Department',
      'Total Tasks',
      'Approved',
      'Corrections',
      'Trashed',
      'Avg Hours/Task',
      'Avg Days/Task',
      'Total Logged Hours',
      'On-Time Rate %',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const p of performance) {
    lines.push(
      [
        p.userName,
        p.department,
        p.totalAssigned,
        p.approvedCount,
        p.correctionCount,
        p.trashedCount,
        p.avgCompletionHours,
        p.avgCompletionDays,
        p.totalLoggedHours,
        p.onTimeRatePercent,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return lines.join('\n');
}

/**
 * Filters Admin/Developer CRM tasks by filter tab.
 * "Active Projects" ('all') excludes trashed and approved projects so approved work
 * moves cleanly into the Approved tab/bar.
 */
export function filterAdminTasksByTab(tasks: TaskItem[], statusFilter: string): TaskItem[] {
  return tasks.filter((t) => {
    if (statusFilter === 'all') {
      return t.status !== TaskStatus.TRASHED && t.status !== TaskStatus.APPROVED;
    }
    if (statusFilter === 'pending') {
      return t.status === TaskStatus.SUBMITTED || t.status === TaskStatus.RESUBMITTED;
    }
    return t.status === statusFilter;
  });
}

