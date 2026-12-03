import { AsyncLocalStorage } from 'node:async_hooks';
import { tmpdir } from 'node:os';
import fs from 'fs';
import path from 'path';
import {
  AttendanceLog,
  AuditLogEntry,
  DailyBriefing,
  DailyProgressReport,
  DEFAULT_ROLE_CONTROLS,
  KeywordAlert,
  NewsArticle,
  NotificationItem,
  ResearchFolder,
  RoleControls,
  SavedArticleRecord,
  TaskItem,
  UserAccount,
  UserRole,
  WorkScheduleBlock,
} from '../src/types.js';

export interface StoredUser extends UserAccount {
  passwordHash: string;
}

export interface ProsmackDatabase {
  workspaceInitialized: boolean;
  roleControls: RoleControls;
  users: StoredUser[];
  tasks: TaskItem[];
  attendanceLogs: AttendanceLog[];
  dailyReports: DailyProgressReport[];
  notifications: NotificationItem[];
  auditLogs: AuditLogEntry[];
  newsArticles: NewsArticle[];
  keywordAlerts: KeywordAlert[];
  researchFolders: ResearchFolder[];
  savedArticles: SavedArticleRecord[];
  dailyBriefings: DailyBriefing[];
  workSchedules: WorkScheduleBlock[];
}

const IS_VERCEL = Boolean(process.env.VERCEL);
const BUNDLED_DB_FILE = path.resolve(process.cwd(), 'data', 'prosmack-db.json');
const DATA_DIR = IS_VERCEL
  ? path.join(tmpdir(), 'prosmack-data')
  : path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'prosmack-db.json');

function buildFreshDatabase(): ProsmackDatabase {
  // An installation without a database uses the configured role passcodes.
  // Existing accounts load their password hashes from their stored records.
  const users: StoredUser[] = [
    {
      id: 'dev-1',
      name: 'Master Developer',
      email: 'dev@prosmack',
      role: UserRole.DEVELOPER,
      department: 'Platform Architecture',
      designation: 'Master Controller Developer',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    },
    {
      id: 'adm-1',
      name: 'Prosmack Admin',
      email: 'admin@prosmack',
      role: UserRole.ADMIN,
      department: 'Operations',
      designation: 'Operations Admin',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    },
    {
      id: 'emp-1',
      name: 'Kavya',
      email: 'kavya@prosmack',
      role: UserRole.EMPLOYEE,
      department: 'Operations',
      designation: 'Team Member',
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: '',
    },
  ];

  return {
    workspaceInitialized: true,
    roleControls: {
      admin: { ...DEFAULT_ROLE_CONTROLS.admin },
      employee: { ...DEFAULT_ROLE_CONTROLS.employee },
    },
    users,
    tasks: [],
    attendanceLogs: [],
    dailyReports: [],
    notifications: [],
    auditLogs: [],
    newsArticles: [],
    keywordAlerts: [],
    researchFolders: [],
    savedArticles: [],
    dailyBriefings: [],
    workSchedules: [],
  };
}

let cachedDb: ProsmackDatabase | null = null;
// Each concurrent request edits its own copy until Redis confirms the commit.
export interface WorkspaceTransaction {
  db: ProsmackDatabase;
  version: number;
  crmSavedAt: number;
  dirty: boolean;
  afterCommit: Array<() => void>;
}
export const workspaceTransaction = new AsyncLocalStorage<WorkspaceTransaction>();

let cachedSavedAt = 0;
let cachedCrmSavedAt = 0;

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function sanitizeUsers(users: unknown[], existingUsers: StoredUser[] = []): StoredUser[] {
  const existingById = new Map(existingUsers.map((u) => [u.id, u]));
  const result: StoredUser[] = [];
  for (const raw of users) {
    if (!raw || typeof raw !== 'object') continue;
    const u = raw as Partial<StoredUser>;
    const id = typeof u.id === 'string' && u.id.trim() ? u.id.trim() : '';
    const email = typeof u.email === 'string' && u.email.trim() ? u.email.trim() : '';
    if (!id || !email) continue;
    const prev = existingById.get(id);
    const passwordHash =
      typeof u.passwordHash === 'string' && u.passwordHash.trim().length > 0
        ? u.passwordHash
        : prev?.passwordHash || '';
    result.push({
      ...(u as StoredUser),
      id,
      name: typeof u.name === 'string' && u.name.trim() ? u.name.trim() : prev?.name || 'User',
      email,
      role: Object.values(UserRole).includes(u.role as UserRole) ? (u.role as UserRole) : prev?.role || UserRole.EMPLOYEE,
      department: typeof u.department === 'string' ? u.department : prev?.department || 'Operations',
      designation: typeof u.designation === 'string' ? u.designation : prev?.designation || 'Team Member',
      active: typeof u.active === 'boolean' ? u.active : prev?.active ?? true,
      createdAt: typeof u.createdAt === 'string' && u.createdAt ? u.createdAt : prev?.createdAt || new Date().toISOString(),
      passwordHash,
    });
  }
  return result;
}

function sanitizeTasks(tasks: unknown[]): TaskItem[] {
  const result: TaskItem[] = [];
  for (const raw of tasks) {
    if (!raw || typeof raw !== 'object') continue;
    const t = raw as Partial<TaskItem>;
    if (typeof t.id !== 'string' || !t.id.trim()) continue;
    const pct = typeof t.progressPercent === 'number' && Number.isFinite(t.progressPercent)
      ? Math.max(0, Math.min(100, Math.round(t.progressPercent)))
      : 0;
    result.push({
      ...(t as TaskItem),
      id: t.id,
      title: typeof t.title === 'string' && t.title ? t.title : 'Untitled Task',
      description: typeof t.description === 'string' ? t.description : '',
      clientOrProject: typeof t.clientOrProject === 'string' ? t.clientOrProject : 'Prosmack Client',
      priority: t.priority === 'high' || t.priority === 'low' ? t.priority : 'medium',
      assignedToId: typeof t.assignedToId === 'string' ? t.assignedToId : '',
      assignedToName: typeof t.assignedToName === 'string' ? t.assignedToName : 'Employee',
      assignedById: typeof t.assignedById === 'string' ? t.assignedById : '',
      assignedByName: typeof t.assignedByName === 'string' ? t.assignedByName : 'Admin',
      assignedAt: typeof t.assignedAt === 'string' && t.assignedAt ? t.assignedAt : new Date().toISOString(),
      dueDate: typeof t.dueDate === 'string' && t.dueDate ? t.dueDate : new Date().toISOString().slice(0, 10),
      progressPercent: pct,
      status: t.status || ('assigned' as TaskItem['status']),
      attachments: Array.isArray(t.attachments) ? t.attachments.filter((a) => Boolean(a && typeof a === 'object')) : [],
      history: Array.isArray(t.history) ? t.history.filter((h) => Boolean(h && typeof h === 'object')) : [],
    });
  }
  return result;
}

function sanitizeNotifications(notifications: unknown[]): NotificationItem[] {
  const result: NotificationItem[] = [];
  for (const raw of notifications) {
    if (!raw || typeof raw !== 'object') continue;
    const n = raw as Partial<NotificationItem>;
    if (typeof n.id !== 'string' || !n.id.trim()) continue;
    result.push({
      ...(n as NotificationItem),
      id: n.id,
      readBy: Array.isArray(n.readBy) ? n.readBy.filter((x): x is string => typeof x === 'string') : [],
      targetRoles: Array.isArray(n.targetRoles) ? n.targetRoles : [],
      targetUserIds: Array.isArray(n.targetUserIds) ? n.targetUserIds : undefined,
    });
  }
  return result;
}

function sanitizeDailyReports(reports: unknown[]): DailyProgressReport[] {
  const result: DailyProgressReport[] = [];
  for (const raw of reports) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<DailyProgressReport>;
    if (typeof r.id !== 'string' || !r.id.trim()) continue;
    result.push({
      ...(r as DailyProgressReport),
      id: r.id,
      relatedTaskIds: Array.isArray(r.relatedTaskIds) ? r.relatedTaskIds.map(String) : [],
    });
  }
  return result;
}

function sanitizeNewsArticles(articles: unknown[]): NewsArticle[] {
  const result: NewsArticle[] = [];
  for (const raw of articles) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Partial<NewsArticle>;
    if (typeof a.id !== 'string' || !a.id.trim()) continue;
    result.push({
      ...(a as NewsArticle),
      id: a.id,
      tags: Array.isArray(a.tags) ? a.tags.map(String) : [],
      threeLineSummary: Array.isArray(a.threeLineSummary) ? a.threeLineSummary.map(String) : [],
    });
  }
  return result;
}

export function hydrateParsedDb(parsed: ProsmackDatabase): ProsmackDatabase {
  parsed.roleControls = {
    admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(parsed.roleControls?.admin || {}) },
    employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(parsed.roleControls?.employee || {}) },
  };
  parsed.users = Array.isArray(parsed.users) ? sanitizeUsers(parsed.users) : [];
  parsed.tasks = Array.isArray(parsed.tasks) ? sanitizeTasks(parsed.tasks) : [];
  parsed.attendanceLogs = Array.isArray(parsed.attendanceLogs) ? parsed.attendanceLogs : [];
  parsed.dailyReports = Array.isArray(parsed.dailyReports) ? sanitizeDailyReports(parsed.dailyReports) : [];
  parsed.notifications = Array.isArray(parsed.notifications) ? sanitizeNotifications(parsed.notifications) : [];
  parsed.auditLogs = Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [];
  parsed.workSchedules = Array.isArray(parsed.workSchedules) ? parsed.workSchedules : [];
  parsed.newsArticles = Array.isArray(parsed.newsArticles) ? sanitizeNewsArticles(parsed.newsArticles) : [];
  parsed.keywordAlerts = Array.isArray(parsed.keywordAlerts) ? parsed.keywordAlerts : [];
  parsed.researchFolders = Array.isArray(parsed.researchFolders) ? parsed.researchFolders : [];
  parsed.savedArticles = Array.isArray(parsed.savedArticles) ? parsed.savedArticles : [];
  parsed.dailyBriefings = Array.isArray(parsed.dailyBriefings) ? parsed.dailyBriefings : [];
  return parsed;
}

export function getDbSavedAt(): number {
  const transaction = workspaceTransaction.getStore();
  if (transaction) return transaction.crmSavedAt;
  if (!cachedDb) loadDb();
  return cachedCrmSavedAt;
}

export function loadDb(): ProsmackDatabase {
  const transaction = workspaceTransaction.getStore();
  if (transaction) return transaction.db;
  if (cachedDb) return cachedDb;
  ensureDirs();
  const candidates = IS_VERCEL ? [DB_FILE, BUNDLED_DB_FILE] : [DB_FILE];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const rawObj = JSON.parse(raw) as ProsmackDatabase & { _savedAt?: number; _crmSavedAt?: number };
      const parsed = hydrateParsedDb(rawObj);
      cachedDb = parsed;
      cachedSavedAt =
        typeof rawObj._savedAt === 'number' && Number.isFinite(rawObj._savedAt)
          ? rawObj._savedAt
          : filePath === BUNDLED_DB_FILE
            ? 0
            : 1;
      const isUnmodifiedSeed =
        parsed.tasks.length === 0 &&
        parsed.attendanceLogs.length === 0 &&
        parsed.dailyReports.length === 0 &&
        parsed.workSchedules.length === 0 &&
        parsed.users.length <= 3;
      cachedCrmSavedAt =
        typeof rawObj._crmSavedAt === 'number' && Number.isFinite(rawObj._crmSavedAt)
          ? rawObj._crmSavedAt
          : isUnmodifiedSeed
            ? 1
            : cachedSavedAt;
      if (IS_VERCEL && filePath !== DB_FILE) {
        persistDbToDisk(cachedDb, cachedSavedAt, cachedCrmSavedAt);
      }
      return cachedDb;
    } catch {
      // Fallback to next candidate or fresh database if corrupted
    }
  }
  cachedDb = buildFreshDatabase();
  cachedSavedAt = 0;
  cachedCrmSavedAt = 0;
  persistDbToDisk(cachedDb, cachedSavedAt, cachedCrmSavedAt);
  return cachedDb;
}

function persistDbToDisk(db: ProsmackDatabase, savedAt: number, crmSavedAt: number): void {
  try {
    ensureDirs();
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(
      tmpFile,
      JSON.stringify({ ...db, _savedAt: savedAt, _crmSavedAt: crmSavedAt }, null, 2),
      'utf8'
    );
    fs.renameSync(tmpFile, DB_FILE);
  } catch {
    // Keep in-memory state if serverless disk write fails
  }
}

export function saveDb(
  db: ProsmackDatabase,
  options: { crmChanged?: boolean } = {}
): number {
  const crmChanged = options.crmChanged !== false;
  const transaction = workspaceTransaction.getStore();
  if (transaction) {
    transaction.db = db;
    transaction.dirty = true;
    if (crmChanged) transaction.crmSavedAt = Math.max(Date.now(), transaction.crmSavedAt + 1);
    return transaction.crmSavedAt;
  }
  cachedDb = db;
  cachedSavedAt = Math.max(Date.now(), cachedSavedAt + 1);
  if (crmChanged) {
    cachedCrmSavedAt = Math.max(Date.now(), cachedCrmSavedAt + 1);
  }
  persistDbToDisk(db, cachedSavedAt, cachedCrmSavedAt);
  return cachedCrmSavedAt;
}

/**
 * Restores CRM collections from a server-verified checkpoint or cloud snapshot
 * only when the incoming state is strictly newer than the current container state.
 */
export function applyRestoredCrmState(
  incoming: Partial<ProsmackDatabase>,
  incomingSavedAt: number,
  force = false
): boolean {
  const db = loadDb();
  const transaction = workspaceTransaction.getStore();
  // Automatic recovery can seed an empty store. Only an explicit restore may
  // replace an already committed shared workspace with a browser/cloud backup.
  if (!force && (transaction?.version || incomingSavedAt <= getDbSavedAt())) {
    return false;
  }
  if (Array.isArray(incoming.users) && incoming.users.length > 0) {
    const normalizedUsers = sanitizeUsers(incoming.users, db.users);
    if (normalizedUsers.length > 0) {
      db.users = normalizedUsers;
    }
  }
  if (incoming.roleControls) {
    db.roleControls = {
      admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(incoming.roleControls.admin || {}) },
      employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(incoming.roleControls.employee || {}) },
    };
  }
  if (Array.isArray(incoming.tasks)) db.tasks = sanitizeTasks(incoming.tasks);
  if (Array.isArray(incoming.attendanceLogs)) db.attendanceLogs = incoming.attendanceLogs.filter((x) => Boolean(x && typeof x === 'object'));
  if (Array.isArray(incoming.dailyReports)) db.dailyReports = sanitizeDailyReports(incoming.dailyReports);
  if (Array.isArray(incoming.notifications)) db.notifications = sanitizeNotifications(incoming.notifications);
  if (Array.isArray(incoming.auditLogs)) db.auditLogs = incoming.auditLogs.filter((x) => Boolean(x && typeof x === 'object'));
  if (Array.isArray(incoming.workSchedules)) db.workSchedules = incoming.workSchedules.filter((x) => Boolean(x && typeof x === 'object'));
  if (Array.isArray(incoming.keywordAlerts)) db.keywordAlerts = incoming.keywordAlerts.filter((x) => Boolean(x && typeof x === 'object'));
  if (Array.isArray(incoming.researchFolders)) db.researchFolders = incoming.researchFolders.filter((x) => Boolean(x && typeof x === 'object'));
  if (Array.isArray(incoming.savedArticles)) db.savedArticles = incoming.savedArticles.filter((x) => Boolean(x && typeof x === 'object'));
  if (typeof incoming.workspaceInitialized === 'boolean') {
    db.workspaceInitialized = incoming.workspaceInitialized;
  }
  if (transaction) {
    transaction.crmSavedAt = Math.max(incomingSavedAt, transaction.crmSavedAt + 1);
    transaction.dirty = true;
    return true;
  }
  cachedDb = db;
  cachedCrmSavedAt = Math.max(incomingSavedAt, cachedCrmSavedAt + 1);
  cachedSavedAt = Math.max(Date.now(), cachedSavedAt + 1);
  persistDbToDisk(db, cachedSavedAt, cachedCrmSavedAt);
  return true;
}

export function toPublicUser(user: StoredUser): UserAccount {
  const { passwordHash: _omit, ...pub } = user;
  return pub;
}
