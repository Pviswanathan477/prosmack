import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateTaskDuration,
  computeMonthlyAnalytics,
  evaluateNoonReportWindow,
  filterAdminTasksByTab,
  filterDuplicateHeadlines,
  filterTodayAndYesterdayNews,
  formatTwoDayWindowLabel,
  generateCrmCsvReport,
  getNewsDayLabel,
  isTodayOrYesterday,
  isWithinTwoDayStorageWindow,
  matchKeywordAlerts,
  sanitizeExternalUrl,
} from './crmLogic';
import { NewsCategory, ReviewDecision, TaskStatus, UserRole } from '../types';

test('calculateTaskDuration computes hours and days accurately', () => {
  const res = calculateTaskDuration('2026-11-01T09:00:00Z', '2026-11-02T21:00:00Z');
  assert.equal(res.hours, 36);
  assert.equal(res.days, 1.5);
  assert.match(res.formatted, /1d 12h/);

  const invalid = calculateTaskDuration('2026-11-02T09:00:00Z', '2026-11-01T09:00:00Z');
  assert.equal(invalid.hours, 0);
  assert.equal(invalid.days, 0);
});

test('computeMonthlyAnalytics aggregates employee hours, days, and review statuses', () => {
  const users = [
    {
      id: 'emp-1',
      name: 'Arun Kumar',
      email: 'arun@prosmack.in',
      role: UserRole.EMPLOYEE,
      department: 'Brand Strategy',
      designation: 'Senior Designer',
      active: true,
      createdAt: '2026-10-01T00:00:00Z',
    },
  ];
  const tasks = [
    {
      id: 't-1',
      title: 'Campaign Identity',
      description: 'Deliver visual kit',
      clientOrProject: 'Apex Motors',
      priority: 'high' as const,
      assignedToId: 'emp-1',
      assignedToName: 'Arun Kumar',
      assignedById: 'adm-1',
      assignedByName: 'Priya Menon',
      assignedAt: '2026-11-10T08:00:00Z',
      dueDate: '2026-11-12T18:00:00Z',
      completedAt: '2026-11-11T08:00:00Z',
      progressPercent: 100,
      status: TaskStatus.APPROVED,
      reviewDecision: ReviewDecision.APPROVED,
      attachments: [],
      history: [],
    },
    {
      id: 't-2',
      title: 'Packaging Deck',
      description: 'Update typography',
      clientOrProject: 'Kaveri Foods',
      priority: 'medium' as const,
      assignedToId: 'emp-1',
      assignedToName: 'Arun Kumar',
      assignedById: 'adm-1',
      assignedByName: 'Priya Menon',
      assignedAt: '2026-11-14T08:00:00Z',
      dueDate: '2026-11-16T18:00:00Z',
      submittedAt: '2026-11-14T20:00:00Z',
      progressPercent: 85,
      status: TaskStatus.CORRECTION_REQUESTED,
      reviewDecision: ReviewDecision.CORRECTION,
      attachments: [],
      history: [],
    },
  ];
  const logs = [
    {
      id: 'log-1',
      userId: 'emp-1',
      userName: 'Arun Kumar',
      date: '2026-11-10',
      loginTime: '2026-11-10T09:00:00Z',
      logoffTime: '2026-11-10T17:30:00Z',
      durationMinutes: 510,
      status: 'completed' as const,
      workMode: 'office' as const,
    },
  ];

  const analytics = computeMonthlyAnalytics(users, tasks, logs, 'November 2026');
  assert.equal(analytics.totalTasks, 2);
  assert.equal(analytics.approvedTasks, 1);
  assert.equal(analytics.correctionTasks, 1);
  assert.equal(analytics.employeePerformance[0].avgCompletionHours, 18);
  assert.equal(analytics.employeePerformance[0].avgCompletionDays, 0.75);
  assert.equal(analytics.employeePerformance[0].totalLoggedHours, 8.5);
});

test('filterDuplicateHeadlines removes near-duplicate headlines while preserving distinct ones', () => {
  const base = {
    category: NewsCategory.ECONOMY,
    language: 'en' as const,
    source: 'The Hindu',
    publishedAt: '2026-11-29T06:00:00Z',
    threeLineSummary: ['Line 1', 'Line 2', 'Line 3'],
    whyItMatters: 'Important',
    businessOpportunity: 'Growth',
    politicalOrIndustryImplications: 'Policy shift',
    originalUrl: 'https://example.com/1',
    isBreaking: false,
    tags: ['RBI'],
  };
  const articles = [
    { ...base, id: '1', originalUrl: 'https://thehindu.com/rbi-1', headline: 'RBI holds repo rate steady amid inflation moderation across India' },
    { ...base, id: '2', originalUrl: 'https://economictimes.com/rbi-2', headline: 'RBI holds repo rate steady amid inflation moderation in India today' },
    { ...base, id: '3', originalUrl: 'https://thehindu.com/stalin-1', headline: 'CM Stalin launches Rs 500 crore Chennai flood drainage project' },
    { ...base, id: '4', originalUrl: 'https://deccanchronicle.com/stalin-2', headline: 'Stalin unveils Rs 500 cr flood mitigation project in Chennai' },
    { ...base, id: '5', originalUrl: 'https://dinamani.com/ta-1', language: 'ta' as const, headline: 'சென்னையில் முதல்வர் ஸ்டாலின் ரூ.500 கோடி வெள்ள வடிகால் திட்டம் தொடங்கி வைத்தார்' },
    { ...base, id: '6', originalUrl: 'https://dailythanthi.com/ta-2', language: 'ta' as const, headline: 'சென்னைக்கு ரூ.500 கோடி வெள்ள வடிகால் திட்டத்தை ஸ்டாலின் தொடங்கி வைத்தார்' },
    { ...base, id: '7', originalUrl: 'https://livemint.com/semi-1', headline: 'Tamil Nadu launches Chennai semiconductor design corridor' },
  ];
  const { unique, removedCount } = filterDuplicateHeadlines(articles);
  assert.equal(unique.length, 4);
  assert.equal(removedCount, 3);
});

test('filterTodayAndYesterdayNews keeps only Today and Yesterday articles sorted newest-first', () => {
  const now = new Date(2026, 10, 30, 23, 59, 0); // 30-11-2026 11:59 PM local
  assert.equal(formatTwoDayWindowLabel(now), '29-11-2026 12:00 AM – 30-11-2026 11:59 PM');

  const todayNewest = new Date(2026, 10, 30, 23, 58, 0).toISOString();
  const todayMorning = new Date(2026, 10, 30, 8, 15, 0).toISOString();
  const yesterdayEvening = new Date(2026, 10, 29, 21, 0, 0).toISOString();
  const yesterdayMidnight = new Date(2026, 10, 29, 0, 0, 0).toISOString();
  const twoDaysAgo = new Date(2026, 10, 28, 23, 59, 59).toISOString();
  const monthsAgo = new Date(2026, 2, 31, 7, 0, 0).toISOString();

  assert.equal(isTodayOrYesterday(todayNewest, now), true);
  assert.equal(isTodayOrYesterday(yesterdayMidnight, now), true);
  assert.equal(isTodayOrYesterday(twoDaysAgo, now), false);
  assert.equal(isTodayOrYesterday('invalid-date', now), false);

  assert.equal(getNewsDayLabel(todayNewest, now), 'Today');
  assert.equal(getNewsDayLabel(yesterdayEvening, now), 'Yesterday');
  assert.equal(getNewsDayLabel(twoDaysAgo, now), null);

  const items = [
    { id: 'old-month', publishedAt: monthsAgo },
    { id: 'y-midnight', publishedAt: yesterdayMidnight },
    { id: 'today-morning', publishedAt: todayMorning },
    { id: 'two-days-ago', publishedAt: twoDaysAgo },
    { id: 'today-newest', publishedAt: todayNewest },
    { id: 'y-evening', publishedAt: yesterdayEvening },
    { id: 'invalid', publishedAt: 'not-a-date' },
  ];

  const filtered = filterTodayAndYesterdayNews(items, now);
  assert.deepEqual(
    filtered.map((i) => i.id),
    ['today-newest', 'today-morning', 'y-evening', 'y-midnight']
  );

  // IST (UTC+5:30 => tzOffsetMinutes = -330): 29-11-2026 00:30 IST is 28-11-2026 19:00 UTC
  const nowUtc = new Date('2026-11-30T12:00:00Z'); // 17:30 IST on 30-11-2026
  const istYesterdayEarlyMorning = '2026-11-28T19:00:00Z'; // 29-11-2026 00:30 AM IST
  const istBeforeYesterday = '2026-11-28T18:00:00Z'; // 28-11-2026 11:30 PM IST
  assert.equal(isWithinTwoDayStorageWindow(istYesterdayEarlyMorning, nowUtc), true);
  assert.equal(isTodayOrYesterday(istYesterdayEarlyMorning, nowUtc, -330), true);
  assert.equal(getNewsDayLabel(istYesterdayEarlyMorning, nowUtc, -330), 'Yesterday');
  assert.equal(isTodayOrYesterday(istBeforeYesterday, nowUtc, -330), false);
});

test('matchKeywordAlerts matches English and Tamil keywords case-insensitively', () => {
  const article = {
    id: 'n-1',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta' as const,
    headline: 'தமிழ்நாடு புதிய மின்சார வாகன கொள்கை அறிவிப்பு',
    source: 'Dinamani',
    publishedAt: '2026-11-29T07:00:00Z',
    threeLineSummary: ['சென்னை மற்றும் கோவையில் புதிய முதலீடு', 'EV உற்பத்திக்கு மானியம்', 'வேலைவாய்ப்பு அதிகரிக்கும்'],
    whyItMatters: 'EV manufacturing boost in Tamil Nadu.',
    businessOpportunity: 'Brand positioning for EV startups.',
    politicalOrIndustryImplications: 'Strong industrial policy momentum.',
    originalUrl: 'https://example.com/ta-1',
    isBreaking: true,
    tags: ['EV', 'Tamil Nadu'],
  };
  const alerts = [
    { id: 'a1', keyword: 'தமிழ்நாடு', entityType: 'industry' as const, createdBy: 'u1', createdAt: '2026-11-29' },
    { id: 'a2', keyword: 'EV', entityType: 'industry' as const, createdBy: 'u1', createdAt: '2026-11-29' },
    { id: 'a3', keyword: 'Aviation', entityType: 'industry' as const, createdBy: 'u1', createdAt: '2026-11-29' },
  ];
  const matched = matchKeywordAlerts(article, alerts);
  assert.equal(matched.length, 2);
});

test('sanitizeExternalUrl blocks javascript: and data: protocols', () => {
  assert.equal(sanitizeExternalUrl('https://www.thehindu.com/news'), 'https://www.thehindu.com/news');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), '#');
  assert.equal(sanitizeExternalUrl('data:text/html,<script>'), '#');
});

test('evaluateNoonReportWindow identifies before and after 12 PM', () => {
  const afternoon = new Date('2026-11-29T13:30:00');
  const morning = new Date('2026-11-29T10:15:00');
  assert.equal(evaluateNoonReportWindow(afternoon).isAfterNoon, true);
  assert.equal(evaluateNoonReportWindow(morning).isAfterNoon, false);
});

test('generateCrmCsvReport neutralizes CSV formula injection', () => {
  const csv = generateCrmCsvReport(
    [
      {
        id: 't1',
        title: '=CMD("calc")',
        description: 'test',
        clientOrProject: 'Client A',
        priority: 'high',
        assignedToId: 'e1',
        assignedToName: 'Karthik',
        assignedById: 'a1',
        assignedByName: 'Admin',
        assignedAt: '2026-11-20T09:00:00Z',
        dueDate: '2026-11-22T09:00:00Z',
        progressPercent: 100,
        status: TaskStatus.APPROVED,
        attachments: [],
        history: [],
      },
    ],
    []
  );
  assert.ok(csv.includes("'=CMD"));
});

test('filterAdminTasksByTab excludes approved and trashed projects from Active Projects', () => {
  const baseTask = {
    description: 'Deliverable',
    clientOrProject: 'Client X',
    priority: 'medium' as const,
    assignedToId: 'e1',
    assignedToName: 'Employee',
    assignedById: 'a1',
    assignedByName: 'Admin',
    assignedAt: '2026-12-01T09:00:00Z',
    dueDate: '2026-12-05',
    progressPercent: 50,
    attachments: [],
    history: [],
  };
  const tasks = [
    { ...baseTask, id: 't-assigned', title: 'Assigned Task', status: TaskStatus.ASSIGNED },
    { ...baseTask, id: 't-prog', title: 'Progress Task', status: TaskStatus.IN_PROGRESS },
    { ...baseTask, id: 't-sub', title: 'Submitted Task', status: TaskStatus.SUBMITTED },
    { ...baseTask, id: 't-corr', title: 'Correction Task', status: TaskStatus.CORRECTION_REQUESTED },
    { ...baseTask, id: 't-app', title: 'Approved Task', status: TaskStatus.APPROVED, progressPercent: 100 },
    { ...baseTask, id: 't-trash', title: 'Trashed Task', status: TaskStatus.TRASHED },
  ];

  const active = filterAdminTasksByTab(tasks, 'all');
  assert.deepEqual(
    active.map((t) => t.id),
    ['t-assigned', 't-prog', 't-sub', 't-corr']
  );

  const approved = filterAdminTasksByTab(tasks, TaskStatus.APPROVED);
  assert.deepEqual(approved.map((t) => t.id), ['t-app']);

  const pending = filterAdminTasksByTab(tasks, 'pending');
  assert.deepEqual(pending.map((t) => t.id), ['t-sub']);
});

