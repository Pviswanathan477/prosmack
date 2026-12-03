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
  ? path.join('/tmp', 'prosmack-data')
  : path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_FILE = path.resolve(DATA_DIR, 'prosmack-db.json');

function buildFreshDatabase(): ProsmackDatabase {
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
      passwordHash:
        'd1e0ac18744656db64fcc7c836fa5fc3:06d2411266e3aa026917e2992e82bf0253b39dd05a2876ba203971b4d78a2ddc9b68b5fe4649b4ad70a9765bc33e9607b80472613610c78b1a92df7321ef7e93',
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
      passwordHash:
        '0fcae7fa6684631329b5037d530136d3:9a68fcb75ed48f1d8e4d0e97a0962acac4b819d9413b7f2a843480ee342084abf30f9be3a130337399e9c542b1503feb707f3f757ee4a00a8b301d00b167e9a1',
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
      passwordHash:
        '55c6b9fcecd654acc67050c0a6cba7e7:bf5fcb7ba08f90ec49bdf5e109beb89677c56da21d5e7e21f7d6c8fd387f37f68273b03304c29623443bc99d0ce1d4f71361f4eb2810c0d685b2e34544bee654',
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
let cachedSavedAt = 0;
let cachedCrmSavedAt = 0;

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function hydrateParsedDb(parsed: ProsmackDatabase): ProsmackDatabase {
  parsed.roleControls = {
    admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(parsed.roleControls?.admin || {}) },
    employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(parsed.roleControls?.employee || {}) },
  };
  parsed.users = Array.isArray(parsed.users) ? parsed.users : [];
  parsed.tasks = Array.isArray(parsed.tasks) ? parsed.tasks : [];
  parsed.attendanceLogs = Array.isArray(parsed.attendanceLogs) ? parsed.attendanceLogs : [];
  parsed.dailyReports = Array.isArray(parsed.dailyReports) ? parsed.dailyReports : [];
  parsed.notifications = Array.isArray(parsed.notifications) ? parsed.notifications : [];
  parsed.auditLogs = Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [];
  parsed.workSchedules = Array.isArray(parsed.workSchedules) ? parsed.workSchedules : [];
  parsed.newsArticles = Array.isArray(parsed.newsArticles) ? parsed.newsArticles : [];
  parsed.keywordAlerts = Array.isArray(parsed.keywordAlerts) ? parsed.keywordAlerts : [];
  parsed.researchFolders = Array.isArray(parsed.researchFolders) ? parsed.researchFolders : [];
  parsed.savedArticles = Array.isArray(parsed.savedArticles) ? parsed.savedArticles : [];
  parsed.dailyBriefings = Array.isArray(parsed.dailyBriefings) ? parsed.dailyBriefings : [];
  return parsed;
}

export function getDbSavedAt(): number {
  if (!cachedDb) loadDb();
  return cachedCrmSavedAt;
}

export function loadDb(): ProsmackDatabase {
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
  if (!force && incomingSavedAt <= cachedCrmSavedAt) {
    return false;
  }
  if (Array.isArray(incoming.users) && incoming.users.length > 0) {
    db.users = incoming.users;
  }
  if (incoming.roleControls) {
    db.roleControls = {
      admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(incoming.roleControls.admin || {}) },
      employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(incoming.roleControls.employee || {}) },
    };
  }
  if (Array.isArray(incoming.tasks)) db.tasks = incoming.tasks;
  if (Array.isArray(incoming.attendanceLogs)) db.attendanceLogs = incoming.attendanceLogs;
  if (Array.isArray(incoming.dailyReports)) db.dailyReports = incoming.dailyReports;
  if (Array.isArray(incoming.notifications)) db.notifications = incoming.notifications;
  if (Array.isArray(incoming.auditLogs)) db.auditLogs = incoming.auditLogs;
  if (Array.isArray(incoming.workSchedules)) db.workSchedules = incoming.workSchedules;
  if (Array.isArray(incoming.keywordAlerts)) db.keywordAlerts = incoming.keywordAlerts;
  if (Array.isArray(incoming.researchFolders)) db.researchFolders = incoming.researchFolders;
  if (Array.isArray(incoming.savedArticles)) db.savedArticles = incoming.savedArticles;
  if (typeof incoming.workspaceInitialized === 'boolean') {
    db.workspaceInitialized = incoming.workspaceInitialized;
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
