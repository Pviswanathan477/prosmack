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

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function hydrateParsedDb(parsed: ProsmackDatabase): ProsmackDatabase {
  parsed.roleControls = {
    admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(parsed.roleControls?.admin || {}) },
    employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(parsed.roleControls?.employee || {}) },
  };
  parsed.workSchedules = Array.isArray(parsed.workSchedules) ? parsed.workSchedules : [];
  parsed.newsArticles = Array.isArray(parsed.newsArticles) ? parsed.newsArticles : [];
  parsed.keywordAlerts = Array.isArray(parsed.keywordAlerts) ? parsed.keywordAlerts : [];
  parsed.researchFolders = Array.isArray(parsed.researchFolders) ? parsed.researchFolders : [];
  parsed.savedArticles = Array.isArray(parsed.savedArticles) ? parsed.savedArticles : [];
  parsed.dailyBriefings = Array.isArray(parsed.dailyBriefings) ? parsed.dailyBriefings : [];
  return parsed;
}

export function loadDb(): ProsmackDatabase {
  if (cachedDb) return cachedDb;
  ensureDirs();
  const candidates = IS_VERCEL ? [DB_FILE, BUNDLED_DB_FILE] : [DB_FILE];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = hydrateParsedDb(JSON.parse(raw) as ProsmackDatabase);
      cachedDb = parsed;
      if (IS_VERCEL && filePath !== DB_FILE) {
        saveDb(cachedDb);
      }
      return cachedDb;
    } catch {
      // Fallback to next candidate or fresh database if corrupted
    }
  }
  cachedDb = buildFreshDatabase();
  saveDb(cachedDb);
  return cachedDb;
}

export function saveDb(db: ProsmackDatabase): void {
  cachedDb = db;
  try {
    ensureDirs();
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch {
    // Keep in-memory state if serverless disk write fails
  }
}

export function toPublicUser(user: StoredUser): UserAccount {
  const { passwordHash: _omit, ...pub } = user;
  return pub;
}
