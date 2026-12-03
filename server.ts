import 'dotenv/config';
import crypto from 'crypto';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  getEnvPasscodeForRole,
  hashPassword,
  SessionPayload,
  signSessionToken,
  verifyConstantTimeSecret,
  verifyPassword,
  verifySessionToken,
} from './server/auth.js';
import {
  analyzeAndSplitProjectByRole,
  assistCrmWriting,
  generateAiWorkSchedule,
  generateAttendanceCalendarInsights,
  generateDailyBriefing,
  runProsmackAiChat,
  streamProsmackAiChat,
} from './server/gemini.js';
import {
  ALL_NEWSPAPER_NAMES,
  capTwoDayArticles,
  collectMinuteNewspaperBatch,
  fetchDirectNewspaperFeeds,
  isDirectNewspaperUrl,
  isRelevantNewsArticle,
  reclassifyAndFilterArticles,
} from './server/newspaperCollector.js';
import {
  buildClearDriveSessionCookie,
  buildClearSessionCookie,
  buildDriveSessionCookie,
  buildSessionCookie,
  DRIVE_SESSION_COOKIE_NAME,
  parseCookieHeader,
  sealDriveTokenPayload,
  sealWorkspaceCheckpoint,
  SESSION_COOKIE_NAME,
  unsealDriveTokenPayload,
  unsealWorkspaceCheckpoint,
} from './server/persistence.js';
import {
  applyRestoredCrmState,
  getDbSavedAt,
  hasServerCrmWrites,
  loadDb,
  saveDb,
  StoredUser,
  toPublicUser,
  UPLOADS_DIR,
} from './server/store.js';
import { flushAfterRequest, isRemoteStoreEnabled, syncBeforeRequest } from './server/remoteStore.js';
import {
  AuditLogEntry,
  NewsCategory,
  NewsLanguage,
  NotificationItem,
  ReviewDecision,
  TaskAttachment,
  TaskItem,
  TaskStatus,
  UserRole,
  WorkScheduleStatus,
} from './src/types.js';
import {
  buildMonthlyAttendanceCalendar,
  generateAttendanceCalendarCsv,
  parseMonthKey,
} from './src/utils/attendanceCalendar.js';
import {
  computeMonthlyAnalytics,
  evaluateNoonReportWindow,
  filterDuplicateHeadlines,
  filterTodayAndYesterdayNews,
  generateCrmCsvReport,
  isWithinTwoDayStorageWindow,
  matchKeywordAlerts,
} from './src/utils/crmLogic.js';
import {
  formatDriveDateFolder,
  isValidDriveId,
  resolveEmployeeDateProjectPath,
  resolveProjectDriveFolderName,
  sanitizeDriveFolderName,
} from './src/utils/driveHelpers.js';
import {
  ASSIGN_EVERYONE_VALUE,
  buildEveryoneTaskPayloads,
  getActiveEmployees,
  normalizeAiSplitPlan,
} from './src/utils/projectSplit.js';
import {
  formatWeekRangeLabel,
  getDayNameForIsoDate,
  getWeekDays,
  getWeekEndIso,
  getWeekStartIso,
  isDateInWorkWeek,
  normalizeWeeklyScheduleBlocks,
  resolveScheduleProgressPatch,
} from './src/utils/workSchedule.js';
import {
  canAssignProjectToEmployee,
  evaluateEmployeeNoonAlert,
  getEmployeeProjectLoad,
  getLeadershipAlertRecipients,
  MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
  normalizeProjectKey,
} from './src/utils/workloadRules.js';

interface AuthedRequest extends Request {
  session?: SessionPayload;
}

const PORT = Number(process.env.PORT) || 3000;

const diskStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

// Unlimited multi-file streaming uploader (no file count cap, no file size cap, all file types supported)
const unlimitedUpload = multer({
  storage: diskStorage,
});

function handleUnlimitedUpload(req: Request, res: Response, next: NextFunction): void {
  unlimitedUpload.array('files')(req, res, (err: unknown) => {
    if (err) {
      const msg = err instanceof Error && err.message ? err.message : 'File upload stream failed.';
      res.status(400).json({ error: msg });
      return;
    }
    next();
  });
}

function safeBody<T extends Record<string, unknown>>(req: Request): Partial<T> {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? (req.body as Partial<T>)
    : {};
}

function isRequestHttps(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req.secure || proto === 'https');
}

function verifySameOriginMutation(req: Request): boolean {
  if (req.headers.authorization || req.headers['x-prosmack-token'] || req.headers['x-requested-with']) {
    return true;
  }
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  if (!hostHeader) return true;
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      return new URL(originHeader).host.toLowerCase() === hostHeader;
    } catch {
      return false;
    }
  }
  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      return new URL(refererHeader).host.toLowerCase() === hostHeader;
    } catch {
      return false;
    }
  }
  return true;
}

function extractBearer(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token) return token;
  }
  const fallbackHeader = req.headers['x-prosmack-token'];
  if (typeof fallbackHeader === 'string' && fallbackHeader.trim()) {
    return fallbackHeader.trim();
  }
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return undefined;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearer(req);
  const session = verifySessionToken(token);
  if (!session) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.session = session;
  next();
}

function requireRoles(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.session || !roles.includes(req.session.role)) {
      res.status(403).json({ error: 'Insufficient permissions for this action.' });
      return;
    }
    next();
  };
}

function appendAudit(actor: SessionPayload, action: string, resource: string, details: string): void {
  const db = loadDb();
  const entry: AuditLogEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    timestamp: new Date().toISOString(),
    actorId: actor.userId,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    resource,
    details,
  };
  db.auditLogs.unshift(entry);
  db.auditLogs = db.auditLogs.slice(0, 250);
  saveDb(db);
}

interface ConnectedSocket {
  ws: WebSocket;
  session: SessionPayload | null;
}

const sockets = new Set<ConnectedSocket>();

function broadcastEvent(
  eventType: string,
  payload: unknown,
  targetRoles?: UserRole[],
  targetUserId?: string,
  targetUserIds?: string[]
): void {
  const message = JSON.stringify({ type: eventType, payload, timestamp: new Date().toISOString() });
  for (const client of sockets) {
    if (client.ws.readyState !== WebSocket.OPEN || !client.session) continue;
    const isDev = client.session.role === UserRole.DEVELOPER;
    const inTargetIds = Array.isArray(targetUserIds) && targetUserIds.includes(client.session.userId);
    if (targetUserId) {
      if (client.session.userId !== targetUserId && !inTargetIds && !isDev) continue;
    } else if (targetRoles || targetUserIds) {
      const roleMatch = targetRoles ? targetRoles.includes(client.session.role) : false;
      if (!roleMatch && !inTargetIds && !isDev) continue;
    }
    client.ws.send(message);
  }
}

function pushNotification(
  notif: Omit<NotificationItem, 'id' | 'createdAt' | 'readBy'>,
  options: { crmChanged?: boolean } = {}
): NotificationItem {
  const db = loadDb();
  const full: NotificationItem = {
    ...notif,
    id: `notif-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    createdAt: new Date().toISOString(),
    readBy: [],
  };
  db.notifications.unshift(full);
  db.notifications = db.notifications.slice(0, 150);
  saveDb(db, options);
  broadcastEvent('notification:created', full, full.targetRoles, full.targetUserId, full.targetUserIds);
  return full;
}

/**
 * Checks whether an employee has finished their work and has 0 remaining active projects.
 * When idle, sends an immediate alert to all Admins, Developers, Team Managers, and Team Leads.
 */
function notifyLeadershipIfEmployeeIdle(
  db: ReturnType<typeof loadDb>,
  employeeId: string,
  completedWorkLabel: string
): boolean {
  const employee = db.users.find((u) => u.id === employeeId);
  if (!employee || employee.role !== UserRole.EMPLOYEE || !employee.active) return false;

  const load = getEmployeeProjectLoad(employee.id, db.tasks);
  if (!load.isIdle) return false;

  const recipients = getLeadershipAlertRecipients(db.users.map(toPublicUser), employee.id);
  const recipientIds = recipients.map((r) => r.id);
  const recipientRoles = Array.from(
    new Set<UserRole>([UserRole.ADMIN, UserRole.DEVELOPER])
  );

  const designationPart = employee.designation ? ` (${employee.designation})` : '';
  pushNotification({
    type: 'employee_available',
    title: 'Employee Available — No Active Project',
    message: `${employee.name}${designationPart} completed "${completedWorkLabel}" and is not working on any other project. Alert sent to Team Manager, Team Lead & Admin.`,
    targetRoles: recipientRoles,
    targetUserIds: recipientIds,
    relatedId: `idle:${employee.id}`,
  });

  return true;
}

export function createApp(): express.Express {
  const app = express();

  // Durable shared workspace (Vercel KV / Upstash Redis): load the latest
  // workspace before every API call and save changes before the response is
  // sent, so refreshes, other serverless instances and new deployments all
  // see the same data instead of a fresh app.
  app.use('/api', async (_req, res, next) => {
    if (!isRemoteStoreEnabled()) {
      next();
      return;
    }
    const originalEnd = res.end.bind(res) as (...args: unknown[]) => Response;
    let ending = false;
    (res as unknown as { end: (...args: unknown[]) => Response }).end = (...args: unknown[]) => {
      if (ending) return originalEnd(...args);
      ending = true;
      flushAfterRequest()
        .catch((err) => console.error('Workspace save to remote store failed:', err))
        .finally(() => originalEnd(...args));
      return res;
    };
    try {
      await syncBeforeRequest();
    } catch (err) {
      console.error('Workspace load from remote store failed:', err);
    }
    next();
  });

  app.use(express.json({ limit: '15mb' }));

  const hydrateFromSealedCheckpoint = (sealedCheckpoint: unknown): boolean => {
    if (typeof sealedCheckpoint !== 'string' || sealedCheckpoint.length === 0) return false;
    const unsealed = unsealWorkspaceCheckpoint(sealedCheckpoint);
    if (!unsealed) return false;
    return applyRestoredCrmState(unsealed.state, unsealed.savedAt);
  };

  // Automatically attach a fresh AES-256-GCM sealedCheckpoint whenever any mutating CRM route commits changes
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const beforeCrmSavedAt = getDbSavedAt();
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      try {
        const afterCrmSavedAt = getDbSavedAt();
        if (
          afterCrmSavedAt > beforeCrmSavedAt &&
          body &&
          typeof body === 'object' &&
          !Array.isArray(body) &&
          !('sealedCheckpoint' in body) &&
          res.statusCode < 400
        ) {
          return origJson({
            ...(body as Record<string, unknown>),
            savedAt: afterCrmSavedAt,
            sealedCheckpoint: sealWorkspaceCheckpoint(loadDb(), afterCrmSavedAt),
          });
        }
      } catch {
        // Fall back to original payload if checkpoint sealing is skipped
      }
      return origJson(body);
    }) as Response['json'];
    next();
  });

  // =========================================================================
  // ALL-IN-ONE AUTHENTICATION (ROLE-BASED AUTO-ROUTING)
  // =========================================================================
  app.get('/api/auth/status', (_req, res) => {
    const db = loadDb();
    const hasEnvPasscodes = Boolean(
      getEnvPasscodeForRole(UserRole.DEVELOPER) ||
        getEnvPasscodeForRole(UserRole.ADMIN) ||
        getEnvPasscodeForRole(UserRole.EMPLOYEE)
    );
    res.json({
      workspaceInitialized: db.workspaceInitialized || hasEnvPasscodes,
      hasEnvPasscodes,
      durableStorage: isRemoteStoreEnabled() ? 'redis' : process.env.VERCEL ? 'ephemeral' : 'local-file',
    });
  });

  app.post('/api/auth/login', (req, res) => {
    const { loginId, email, password, sealedCheckpoint } = safeBody<{
      loginId?: string;
      email?: string;
      password?: string;
      sealedCheckpoint?: string;
    }>(req);

    hydrateFromSealedCheckpoint(sealedCheckpoint);

    const db = loadDb();

    const rawId = typeof loginId === 'string' && loginId.trim() ? loginId : email;
    const cleanLoginId = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!cleanLoginId || !cleanPass) {
      res.status(400).json({ error: 'Login ID and password are required.' });
      return;
    }

    const user = db.users.find((u) => u.email.toLowerCase() === cleanLoginId);
    if (!user || !user.active) {
      res.status(401).json({ error: 'Invalid login ID, password, or suspended account.' });
      return;
    }

    const envOverride = getEnvPasscodeForRole(user.role);
    if (!user.passwordHash && !envOverride) {
      res.status(401).json({
        error: 'Password not yet configured for this account. Ask the Developer Master Controller to set a password.',
      });
      return;
    }

    const matchesStoredHash = user.passwordHash ? verifyPassword(cleanPass, user.passwordHash) : false;
    const matchesEnvOverride = envOverride ? verifyConstantTimeSecret(cleanPass, envOverride) : false;
    const authenticated = matchesStoredHash || matchesEnvOverride;

    if (!authenticated) {
      res.status(401).json({ error: 'Invalid login ID or password.' });
      return;
    }

    const token = signSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    });

    res.setHeader('Set-Cookie', buildSessionCookie(token, isRequestHttps(req)));

    const savedAt = getDbSavedAt();
    res.json({
      token,
      user: toPublicUser(user),
      savedAt,
      sealedCheckpoint: sealWorkspaceCheckpoint(db, savedAt),
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    const isHttps = isRequestHttps(req);
    res.setHeader('Set-Cookie', [
      buildClearSessionCookie(isHttps),
      buildClearDriveSessionCookie(isHttps),
    ]);
    res.json({ ok: true });
  });

  app.get('/api/drive/session', requireAuth, (req: AuthedRequest, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const rawSealed = cookies[DRIVE_SESSION_COOKIE_NAME];
    const unsealed = unsealDriveTokenPayload(rawSealed);
    if (!unsealed || unsealed.userId !== req.session!.userId || unsealed.expiresAt <= Date.now()) {
      res.json({ connected: false, accessToken: null, email: null, displayName: null, expiresAt: null });
      return;
    }
    res.json({
      connected: true,
      accessToken: unsealed.accessToken,
      email: unsealed.email || null,
      displayName: unsealed.displayName || null,
      expiresAt: unsealed.expiresAt,
    });
  });

  app.post('/api/drive/session', requireAuth, (req: AuthedRequest, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin Drive session update rejected.' });
      return;
    }
    const body = safeBody<{
      accessToken?: unknown;
      email?: unknown;
      displayName?: unknown;
      expiresInSeconds?: unknown;
    }>(req);
    const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    if (!accessToken || accessToken.length > 4096 || /\s/.test(accessToken)) {
      res.status(400).json({ error: 'Valid Google Drive access token is required.' });
      return;
    }
    const rawTtl = Number(body?.expiresInSeconds);
    const ttlSeconds = Number.isFinite(rawTtl) ? Math.max(60, Math.min(3600, Math.round(rawTtl))) : 3300;
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const email = typeof body?.email === 'string' ? body.email.trim().slice(0, 180) : undefined;
    const displayName = typeof body?.displayName === 'string' ? body.displayName.trim().slice(0, 120) : undefined;

    const sealed = sealDriveTokenPayload({
      userId: req.session!.userId,
      accessToken,
      email,
      displayName,
      expiresAt,
    });
    res.setHeader('Set-Cookie', buildDriveSessionCookie(sealed, isRequestHttps(req), ttlSeconds));
    res.json({ connected: true, expiresAt });
  });

  app.post('/api/drive/session/logout', (req, res) => {
    if (!verifySameOriginMutation(req)) {
      res.status(403).json({ error: 'Cross-origin Drive sign-out rejected.' });
      return;
    }
    res.setHeader('Set-Cookie', buildClearDriveSessionCookie(isRequestHttps(req)));
    res.json({ ok: true });
  });

  app.post('/api/workspace/hydrate-checkpoint', (req, res) => {
    const { sealedCheckpoint } = safeBody<{ sealedCheckpoint?: unknown }>(req);
    const unsealed = unsealWorkspaceCheckpoint(sealedCheckpoint);
    if (!unsealed) {
      res.status(400).json({ error: 'Invalid or expired workspace checkpoint.' });
      return;
    }
    const restored = applyRestoredCrmState(unsealed.state, unsealed.savedAt);
    res.json({ restored, savedAt: getDbSavedAt() });
  });

  const handleSessionRestore = (req: Request, res: Response): void => {
    const body = safeBody<{ sealedCheckpoint?: unknown }>(req);
    hydrateFromSealedCheckpoint(body.sealedCheckpoint);

    const token = extractBearer(req);
    const session = verifySessionToken(token);
    if (!session) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const db = loadDb();
    const user = db.users.find((u) => u.id === session.userId && u.active);
    if (!user) {
      res.json({ authenticated: false, user: null });
      return;
    }
    const savedAt = getDbSavedAt();
    res.json({
      authenticated: true,
      user: toPublicUser(user),
      token,
      savedAt,
      hasServerCrmWrites: hasServerCrmWrites(),
      sealedCheckpoint: sealWorkspaceCheckpoint(db, savedAt),
    });
  };

  app.get('/api/auth/session', handleSessionRestore);
  app.post('/api/auth/session', handleSessionRestore);

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = db.users.find((u) => u.id === req.session!.userId && u.active);
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({
      user: toPublicUser(user),
      token: extractBearer(req),
      savedAt: getDbSavedAt(),
    });
  });

  // =========================================================================
  // WORKSPACE BOOTSTRAP — SINGLE-REQUEST ROLE-SCOPED HYDRATION
  // =========================================================================
  const handleWorkspaceBootstrap = (req: AuthedRequest, res: Response): void => {
    const body = safeBody<{ sealedCheckpoint?: unknown }>(req);
    hydrateFromSealedCheckpoint(body.sealedCheckpoint);

    const db = loadDb();
    const session = req.session!;
    const isEmployee = session.role === UserRole.EMPLOYEE;

    const publicUsers = db.users.map(toPublicUser);
    const users = isEmployee
      ? publicUsers.filter((u) => u.id === session.userId)
      : publicUsers;

    const tasks = isEmployee
      ? db.tasks.filter((t) => t.assignedToId === session.userId)
      : db.tasks;

    const attendanceLogs = isEmployee
      ? db.attendanceLogs.filter((l) => l.userId === session.userId)
      : db.attendanceLogs;

    const reports = isEmployee
      ? db.dailyReports.filter((r) => r.userId === session.userId)
      : db.dailyReports;

    const schedules = isEmployee
      ? db.workSchedules.filter((b) => b.userId === session.userId)
      : db.workSchedules;

    const notifications = db.notifications.filter((n) => {
      if (session.role === UserRole.DEVELOPER) return true;
      if (Array.isArray(n.targetUserIds) && n.targetUserIds.includes(session.userId)) return true;
      if (n.targetUserId) return n.targetUserId === session.userId;
      return Array.isArray(n.targetRoles) && n.targetRoles.includes(session.role);
    });

    const savedAt = getDbSavedAt();
    const payload: Record<string, unknown> = {
      users,
      tasks,
      attendanceLogs,
      reports,
      notifications,
      roleControls: db.roleControls,
      schedules,
      savedAt,
      hasServerCrmWrites: hasServerCrmWrites(),
      sealedCheckpoint: sealWorkspaceCheckpoint(db, savedAt),
    };

    if (session.role === UserRole.DEVELOPER || session.role === UserRole.ADMIN) {
      const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      payload.analytics = computeMonthlyAnalytics(publicUsers, db.tasks, db.attendanceLogs, monthLabel);
    }

    if (session.role === UserRole.DEVELOPER) {
      payload.auditLogs = db.auditLogs;
      payload.stats = {
        usersCount: db.users.length,
        tasksCount: db.tasks.length,
        attendanceCount: db.attendanceLogs.length,
        reportsCount: db.dailyReports.length,
        newsCount: db.newsArticles.length,
        connectedClients: sockets.size,
      };
    }

    res.json(payload);
  };

  app.get('/api/workspace/bootstrap', requireAuth, handleWorkspaceBootstrap);
  app.post('/api/workspace/bootstrap', requireAuth, handleWorkspaceBootstrap);

  app.get(
    '/api/workspace/cloud-snapshot',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (_req: AuthedRequest, res) => {
      const db = loadDb();
      const savedAt = getDbSavedAt();
      res.json({
        savedAt,
        roleControls: db.roleControls,
        users: db.users,
        tasks: db.tasks,
        attendanceLogs: db.attendanceLogs,
        dailyReports: db.dailyReports,
        notifications: db.notifications.slice(0, 150),
        auditLogs: db.auditLogs.slice(0, 200),
        workSchedules: db.workSchedules,
      });
    }
  );

  app.post(
    '/api/workspace/restore-from-cloud',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const body = safeBody<{
        savedAt?: number;
        users?: StoredUser[];
        tasks?: TaskItem[];
        attendanceLogs?: typeof loadDb extends () => infer D ? D extends { attendanceLogs: infer A } ? A : never : never;
        dailyReports?: ReturnType<typeof loadDb>['dailyReports'];
        notifications?: NotificationItem[];
        auditLogs?: AuditLogEntry[];
        workSchedules?: ReturnType<typeof loadDb>['workSchedules'];
        roleControls?: ReturnType<typeof loadDb>['roleControls'];
        force?: boolean;
      }>(req);

      if (!Array.isArray(body.users) || body.users.length === 0) {
        res.status(400).json({ error: 'Valid cloud workspace users are required.' });
        return;
      }

      const incomingSavedAt =
        typeof body.savedAt === 'number' && Number.isFinite(body.savedAt) && body.savedAt > 0
          ? body.savedAt
          : Date.now();

      const restored = applyRestoredCrmState(
        {
          users: body.users,
          tasks: Array.isArray(body.tasks) ? body.tasks : undefined,
          attendanceLogs: Array.isArray(body.attendanceLogs) ? body.attendanceLogs : undefined,
          dailyReports: Array.isArray(body.dailyReports) ? body.dailyReports : undefined,
          notifications: Array.isArray(body.notifications) ? body.notifications : undefined,
          auditLogs: Array.isArray(body.auditLogs) ? body.auditLogs : undefined,
          workSchedules: Array.isArray(body.workSchedules) ? body.workSchedules : undefined,
          roleControls: body.roleControls,
        },
        incomingSavedAt,
        Boolean(body.force)
      );

      const db = loadDb();
      const savedAt = getDbSavedAt();
      res.json({
        restored,
        savedAt,
        sealedCheckpoint: sealWorkspaceCheckpoint(db, savedAt),
      });
    }
  );

  // =========================================================================
  // DEVELOPER MASTER CONTROLLER — ADMIN & EMPLOYEE PERMISSION CONTROLS
  // =========================================================================
  app.get('/api/controls', requireAuth, (_req: AuthedRequest, res) => {
    const db = loadDb();
    res.json({ roleControls: db.roleControls });
  });

  app.patch('/api/controls', requireAuth, requireRoles(UserRole.DEVELOPER), (req: AuthedRequest, res) => {
    const db = loadDb();
    const body = safeBody<{
      admin?: Partial<typeof db.roleControls.admin>;
      employee?: Partial<typeof db.roleControls.employee>;
    }>(req);

    const updatedKeys: string[] = [];

    if (body.admin && typeof body.admin === 'object') {
      const adminKeys = [
        'canAssignTasks',
        'canReviewProjects',
        'canDeleteProjects',
        'canManageEmployees',
        'canExportReports',
        'canAccessNewsroom',
      ] as const;
      for (const k of adminKeys) {
        if (typeof body.admin[k] === 'boolean') {
          db.roleControls.admin[k] = body.admin[k] as boolean;
          updatedKeys.push(`admin.${k}=${body.admin[k]}`);
        }
      }
    }

    if (body.employee && typeof body.employee === 'object') {
      const empKeys = [
        'canClockAttendance',
        'canUpdateTaskProgress',
        'canUploadAttachments',
        'canSubmitDailyReports',
        'canAccessNewsroom',
      ] as const;
      for (const k of empKeys) {
        if (typeof body.employee[k] === 'boolean') {
          db.roleControls.employee[k] = body.employee[k] as boolean;
          updatedKeys.push(`employee.${k}=${body.employee[k]}`);
        }
      }
    }

    saveDb(db);
    appendAudit(
      req.session!,
      'CONTROLS_UPDATED',
      'system:controls',
      `Updated role controls: ${updatedKeys.join(', ') || 'none'}`
    );
    broadcastEvent('controls:updated', { roleControls: db.roleControls });
    res.json({ roleControls: db.roleControls });
  });

  // =========================================================================
  // OFFICE CRM — MASTER CONTROLLER DEVELOPER & ADMIN USER MANAGEMENT
  // =========================================================================
  app.get('/api/users', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const role = req.session!.role;
    if (role === UserRole.DEVELOPER || role === UserRole.ADMIN) {
      res.json({ users: db.users.map(toPublicUser) });
      return;
    }
    const self = db.users.filter((u) => u.id === req.session!.userId).map(toPublicUser);
    res.json({ users: self });
  });

  app.post('/api/users', requireAuth, requireRoles(UserRole.DEVELOPER, UserRole.ADMIN), (req: AuthedRequest, res) => {
    const db = loadDb();
    const {
      name,
      loginId,
      email,
      role,
      department,
      designation,
      password,
      driveFolderId,
      driveFolderName,
      driveFolderUrl,
    } = safeBody<{
      name?: string;
      loginId?: string;
      email?: string;
      role?: UserRole;
      department?: string;
      designation?: string;
      password?: string;
      driveFolderId?: string;
      driveFolderName?: string;
      driveFolderUrl?: string;
    }>(req);

    const cleanName = typeof name === 'string' ? name.trim() : '';
    const rawId = typeof loginId === 'string' && loginId.trim() ? loginId : email;
    const cleanLoginId = typeof rawId === 'string' ? rawId.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password.trim() : '';
    const targetRole = role && Object.values(UserRole).includes(role) ? role : UserRole.EMPLOYEE;

    if (!cleanName || cleanLoginId.length < 3 || /\s/.test(cleanLoginId) || cleanPass.length < 4) {
      res.status(400).json({
        error: 'Name, valid Login ID (no spaces, min 3 chars), and password (min 4 chars) are required.',
      });
      return;
    }

    if (req.session!.role === UserRole.ADMIN) {
      if (!db.roleControls.admin.canManageEmployees) {
        res.status(403).json({ error: 'Employee account management is currently disabled by the Developer.' });
        return;
      }
      if (targetRole !== UserRole.EMPLOYEE) {
        res.status(403).json({
          error: 'Admins can only create Employee accounts. Master Controller Developer access is required for Admin or Developer accounts.',
        });
        return;
      }
    }

    if (db.users.some((u) => u.email.toLowerCase() === cleanLoginId)) {
      res.status(409).json({ error: 'An account with this Login ID already exists.' });
      return;
    }

    const validDriveFolderId = isValidDriveId(driveFolderId) ? driveFolderId.trim() : undefined;
    const safeFolderName = validDriveFolderId
      ? sanitizeDriveFolderName(driveFolderName || cleanName)
      : undefined;
    const safeFolderUrl =
      validDriveFolderId && typeof driveFolderUrl === 'string' && driveFolderUrl.startsWith('https://drive.google.com/')
        ? driveFolderUrl.slice(0, 300)
        : validDriveFolderId
          ? `https://drive.google.com/drive/folders/${validDriveFolderId}`
          : undefined;

    const created: StoredUser = {
      id: `${targetRole.slice(0, 3)}-${Date.now()}`,
      name: cleanName.slice(0, 80),
      email: cleanLoginId.slice(0, 120),
      role: targetRole,
      department: String(department || 'Operations').trim().slice(0, 60),
      designation: String(designation || (targetRole === UserRole.ADMIN ? 'Operations Admin' : 'Team Member'))
        .trim()
        .slice(0, 60),
      active: true,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(cleanPass),
      ...(validDriveFolderId
        ? {
            driveFolderId: validDriveFolderId,
            driveFolderName: safeFolderName,
            driveFolderUrl: safeFolderUrl,
          }
        : {}),
    };

    db.users.push(created);
    saveDb(db);
    appendAudit(
      req.session!,
      'USER_CREATED',
      `user:${created.id}`,
      `Created ${created.role} account for ${created.name} (${created.email})${
        validDriveFolderId ? ` with Drive folder "${safeFolderName}"` : ''
      }`
    );
    broadcastEvent('users:updated', { user: toPublicUser(created) }, [UserRole.DEVELOPER, UserRole.ADMIN]);
    res.status(201).json({ user: toPublicUser(created) });
  });

  app.patch('/api/users/:id', requireAuth, requireRoles(UserRole.DEVELOPER, UserRole.ADMIN), (req: AuthedRequest, res) => {
    const db = loadDb();
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const isDev = req.session!.role === UserRole.DEVELOPER;
    if (!isDev) {
      if (!db.roleControls.admin.canManageEmployees) {
        res.status(403).json({ error: 'Employee account management is currently disabled by the Developer.' });
        return;
      }
      if (target.role !== UserRole.EMPLOYEE) {
        res.status(403).json({ error: 'Admins can only modify Employee accounts.' });
        return;
      }
    }

    const {
      name,
      loginId,
      email,
      role,
      active,
      department,
      designation,
      password,
      driveFolderId,
      driveFolderName,
      driveFolderUrl,
    } = safeBody<{
      name?: string;
      loginId?: string;
      email?: string;
      role?: UserRole;
      active?: boolean;
      department?: string;
      designation?: string;
      password?: string;
      driveFolderId?: string;
      driveFolderName?: string;
      driveFolderUrl?: string;
    }>(req);

    const changes: string[] = [];

    if (typeof active === 'boolean') {
      if (target.id === req.session!.userId && !active) {
        res.status(400).json({ error: 'You cannot suspend your own active account.' });
        return;
      }
      target.active = active;
      changes.push(`active=${active}`);
    }

    if (typeof department === 'string' && department.trim()) {
      target.department = department.trim().slice(0, 60);
      changes.push('department');
    }

    if (typeof designation === 'string' && designation.trim()) {
      target.designation = designation.trim().slice(0, 60);
      changes.push('designation');
    }

    if (isValidDriveId(driveFolderId)) {
      target.driveFolderId = driveFolderId.trim();
      target.driveFolderName = sanitizeDriveFolderName(driveFolderName || target.name);
      target.driveFolderUrl =
        typeof driveFolderUrl === 'string' && driveFolderUrl.startsWith('https://drive.google.com/')
          ? driveFolderUrl.slice(0, 300)
          : `https://drive.google.com/drive/folders/${target.driveFolderId}`;
      changes.push('driveFolder');
    }

    if (isDev) {
      if (typeof name === 'string' && name.trim()) {
        target.name = name.trim().slice(0, 80);
        changes.push('name');
      }

      const nextLoginRaw = typeof loginId === 'string' && loginId.trim() ? loginId : email;
      if (typeof nextLoginRaw === 'string' && nextLoginRaw.trim()) {
        const cleanNextId = nextLoginRaw.trim().toLowerCase();
        if (cleanNextId.length < 3 || /\s/.test(cleanNextId)) {
          res.status(400).json({ error: 'Login ID must be at least 3 characters with no spaces.' });
          return;
        }
        if (db.users.some((u) => u.id !== target.id && u.email.toLowerCase() === cleanNextId)) {
          res.status(409).json({ error: 'Another account already uses this Login ID.' });
          return;
        }
        target.email = cleanNextId.slice(0, 120);
        changes.push('loginId');
      }

      if (role && Object.values(UserRole).includes(role)) {
        if (target.id === req.session!.userId && role !== UserRole.DEVELOPER) {
          res.status(400).json({ error: 'You cannot change your own Developer Master Controller role.' });
          return;
        }
        target.role = role;
        changes.push(`role=${role}`);
      }
    }

    if (typeof password === 'string' && password.trim().length > 0) {
      const cleanPass = password.trim();
      if (cleanPass.length < 4) {
        res.status(400).json({ error: 'New password must be at least 4 characters.' });
        return;
      }
      target.passwordHash = hashPassword(cleanPass);
      changes.push('passwordReset');
    }

    saveDb(db);
    appendAudit(
      req.session!,
      'USER_UPDATED',
      `user:${target.id}`,
      `Updated ${target.name} (${target.email}): ${changes.join(', ') || 'profile'}`
    );
    broadcastEvent('users:updated', { user: toPublicUser(target) }, [UserRole.DEVELOPER, UserRole.ADMIN]);
    res.json({ user: toPublicUser(target) });
  });

  app.delete('/api/users/:id', requireAuth, requireRoles(UserRole.DEVELOPER), (req: AuthedRequest, res) => {
    const db = loadDb();
    const index = db.users.findIndex((u) => u.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const target = db.users[index];
    if (target.id === req.session!.userId) {
      res.status(400).json({ error: 'You cannot delete your own active Developer account.' });
      return;
    }
    db.users.splice(index, 1);
    saveDb(db);
    appendAudit(
      req.session!,
      'USER_DELETED',
      `user:${target.id}`,
      `Deleted ${target.role} account ${target.name} (${target.email})`
    );
    broadcastEvent('users:updated', { deletedUserId: target.id }, [UserRole.DEVELOPER, UserRole.ADMIN]);
    res.json({ deleted: true, id: target.id });
  });

  // =========================================================================
  // OFFICE CRM — TASKS, PROGRESS %, ATTACHMENTS & ADMIN REVIEW
  // =========================================================================
  app.get('/api/tasks', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const session = req.session!;
    const tasks =
      session.role === UserRole.EMPLOYEE
        ? db.tasks.filter((t) => t.assignedToId === session.userId)
        : db.tasks;
    res.json({ tasks });
  });

  const createAssignedTasksBatch = (
    db: ReturnType<typeof loadDb>,
    session: SessionPayload,
    items: Array<{
      title: string;
      description: string;
      clientOrProject: string;
      priority: 'high' | 'medium' | 'low';
      dueDate: string;
      assignedToId: string;
      assignedToName: string;
      historyNote?: string;
    }>,
    auditAction: string,
    auditSummary: string
  ): TaskItem[] => {
    const now = new Date().toISOString();
    const baseStamp = Date.now();
    const created: TaskItem[] = items.map((item, idx) => ({
      id: `tsk-${String(baseStamp).slice(-5)}-${crypto.randomBytes(2).toString('hex')}`,
      title: item.title.trim().slice(0, 140),
      description: item.description.trim().slice(0, 1200) || 'Complete assigned deliverable and upload proof.',
      clientOrProject: item.clientOrProject.trim().slice(0, 100) || 'Prosmack Client',
      priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium',
      assignedToId: item.assignedToId,
      assignedToName: item.assignedToName,
      assignedById: session.userId,
      assignedByName: session.name,
      assignedAt: now,
      dueDate: String(item.dueDate).slice(0, 20),
      progressPercent: 0,
      status: TaskStatus.ASSIGNED,
      attachments: [],
      history: [
        {
          id: `h-${baseStamp}-${idx + 1}`,
          timestamp: now,
          actorName: session.name,
          actorRole: session.role,
          action: 'Task Assigned',
          note: item.historyNote || `Due ${item.dueDate}`,
        },
      ],
    }));

    for (let i = created.length - 1; i >= 0; i--) {
      db.tasks.unshift(created[i]);
    }
    saveDb(db);

    const targetRef = created.length === 1 ? `task:${created[0].id}` : `tasks:batch:${created.length}`;
    appendAudit(session, auditAction, targetRef, auditSummary);

    for (const task of created) {
      broadcastEvent('task:created', task);
      pushNotification({
        type: 'task_assigned',
        title: 'New Task Assigned',
        message: `${session.name} assigned "${task.title}" (Due ${task.dueDate}).`,
        targetRoles: [UserRole.EMPLOYEE],
        targetUserId: task.assignedToId,
        relatedId: task.id,
      });
    }

    return created;
  };

  app.post('/api/tasks', requireAuth, requireRoles(UserRole.DEVELOPER, UserRole.ADMIN), (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canAssignTasks) {
      res.status(403).json({ error: 'Task assignment is currently disabled for Admins by the Developer.' });
      return;
    }
    const { title, description, clientOrProject, priority, assignedToId, dueDate } = safeBody<{
      title?: string;
      description?: string;
      clientOrProject?: string;
      priority?: 'high' | 'medium' | 'low';
      assignedToId?: string;
      dueDate?: string;
    }>(req);

    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    const cleanDesc = typeof description === 'string' ? description.trim() : '';
    const cleanClient = typeof clientOrProject === 'string' ? clientOrProject.trim() : '';
    const safePriority: 'high' | 'medium' | 'low' =
      priority === 'high' || priority === 'low' ? priority : 'medium';

    if (!cleanTitle || !assignedToId || !dueDate) {
      res.status(400).json({ error: 'Task title, assigned employee, and due date are required.' });
      return;
    }

    if (assignedToId === ASSIGN_EVERYONE_VALUE) {
      const activeEmployees = getActiveEmployees(db.users.map(toPublicUser));
      if (activeEmployees.length === 0) {
        res.status(400).json({ error: 'No active employees found to assign this task to.' });
        return;
      }

      const eligibleEmployees = [];
      const skippedEmployees: Array<{ id: string; name: string; activeProjectCount: number }> = [];
      for (const emp of activeEmployees) {
        const check = canAssignProjectToEmployee({
          userId: emp.id,
          userName: emp.name,
          clientOrProject: cleanClient,
          taskTitle: cleanTitle,
          tasks: db.tasks,
        });
        if (check.allowed) {
          eligibleEmployees.push(emp);
        } else {
          skippedEmployees.push({
            id: emp.id,
            name: emp.name,
            activeProjectCount: check.activeProjectCount,
          });
        }
      }

      if (eligibleEmployees.length === 0) {
        res.status(400).json({
          error: `All ${activeEmployees.length} active employee(s) already hold the maximum ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects.`,
          skippedEmployees,
        });
        return;
      }

      const payloads = buildEveryoneTaskPayloads(
        {
          title: cleanTitle,
          description: cleanDesc,
          clientOrProject: cleanClient,
          priority: safePriority,
          dueDate: String(dueDate).slice(0, 20),
        },
        eligibleEmployees
      ).map((p) => ({
        ...p,
        historyNote: `Assigned to Everyone (${eligibleEmployees.length} eligible employee${eligibleEmployees.length === 1 ? '' : 's'}) • Due ${p.dueDate}`,
      }));

      const created = createAssignedTasksBatch(
        db,
        req.session!,
        payloads,
        'TASK_CREATED_EVERYONE',
        `Assigned "${cleanTitle}" to ${createdCountLabel(eligibleEmployees.length)}${skippedEmployees.length > 0 ? ` (${skippedEmployees.length} skipped at ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE}-project limit)` : ''}`
      );

      res.status(201).json({
        task: created[0],
        tasks: created,
        assignedCount: created.length,
        assignedToEveryone: true,
        skippedEmployees,
      });
      return;
    }

    const assignee = db.users.find((u) => u.id === assignedToId);
    if (!assignee) {
      res.status(404).json({ error: 'Assigned employee not found.' });
      return;
    }

    const capCheck = canAssignProjectToEmployee({
      userId: assignee.id,
      userName: assignee.name,
      clientOrProject: cleanClient,
      taskTitle: cleanTitle,
      tasks: db.tasks,
    });
    if (!capCheck.allowed) {
      res.status(400).json({ error: capCheck.reason });
      return;
    }

    const created = createAssignedTasksBatch(
      db,
      req.session!,
      [
        {
          title: cleanTitle,
          description: cleanDesc,
          clientOrProject: cleanClient,
          priority: safePriority,
          dueDate: String(dueDate).slice(0, 20),
          assignedToId: assignee.id,
          assignedToName: assignee.name,
        },
      ],
      'TASK_CREATED',
      `Assigned "${cleanTitle}" to ${assignee.name}`
    );

    res.status(201).json({ task: created[0], tasks: created, assignedCount: 1 });
  });

  function createdCountLabel(count: number): string {
    return `${count} active employee${count === 1 ? '' : 's'}`;
  }

  app.post('/api/tasks/batch', requireAuth, requireRoles(UserRole.DEVELOPER, UserRole.ADMIN), (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canAssignTasks) {
      res.status(403).json({ error: 'Task assignment is currently disabled for Admins by the Developer.' });
      return;
    }

    const { clientOrProject, tasks: rawItems, sourceProjectTitle } = safeBody<{
      clientOrProject?: string;
      sourceProjectTitle?: string;
      tasks?: Array<{
        title?: string;
        description?: string;
        assignedToId?: string;
        priority?: 'high' | 'medium' | 'low';
        dueDate?: string;
        requiredRole?: string;
      }>;
    }>(req);

    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      res.status(400).json({ error: 'Provide at least one split task to assign.' });
      return;
    }

    const cleanClient = typeof clientOrProject === 'string' ? clientOrProject.trim() : '';
    const batchPayloads: Array<{
      title: string;
      description: string;
      clientOrProject: string;
      priority: 'high' | 'medium' | 'low';
      dueDate: string;
      assignedToId: string;
      assignedToName: string;
      historyNote?: string;
    }> = [];

    const pendingProjectKeysByUser = new Map<string, string[]>();

    for (const item of rawItems.slice(0, 25)) {
      const cleanTitle = typeof item.title === 'string' ? item.title.trim() : '';
      const cleanDesc = typeof item.description === 'string' ? item.description.trim() : '';
      const dueDate = typeof item.dueDate === 'string' ? item.dueDate.trim().slice(0, 20) : '';
      const assignee = db.users.find((u) => u.id === item.assignedToId);

      if (!cleanTitle || !assignee || !dueDate) {
        res.status(400).json({
          error: 'Every split task requires a valid title, active employee, and due date.',
        });
        return;
      }

      const effectiveProject = cleanClient || (typeof sourceProjectTitle === 'string' ? sourceProjectTitle.trim() : '') || cleanTitle;
      const pendingKeys = pendingProjectKeysByUser.get(assignee.id) || [];
      const capCheck = canAssignProjectToEmployee({
        userId: assignee.id,
        userName: assignee.name,
        clientOrProject: effectiveProject,
        taskTitle: cleanTitle,
        tasks: db.tasks,
        pendingProjectKeysForUser: pendingKeys,
      });
      if (!capCheck.allowed) {
        res.status(400).json({ error: capCheck.reason });
        return;
      }

      const incomingKey = normalizeProjectKey(effectiveProject, cleanTitle);
      if (!pendingKeys.includes(incomingKey)) {
        pendingKeys.push(incomingKey);
        pendingProjectKeysByUser.set(assignee.id, pendingKeys);
      }

      const roleTag = typeof item.requiredRole === 'string' && item.requiredRole.trim()
        ? `Role: ${item.requiredRole.trim()} • `
        : '';

      batchPayloads.push({
        title: cleanTitle,
        description: cleanDesc,
        clientOrProject: effectiveProject || 'Prosmack Client',
        priority: item.priority === 'high' || item.priority === 'low' ? item.priority : 'medium',
        dueDate,
        assignedToId: assignee.id,
        assignedToName: assignee.name,
        historyNote: `${roleTag}AI Role Split • Due ${dueDate}`,
      });
    }

    const projectLabel =
      typeof sourceProjectTitle === 'string' && sourceProjectTitle.trim()
        ? `"${sourceProjectTitle.trim().slice(0, 100)}"`
        : 'AI role-split project';

    const created = createAssignedTasksBatch(
      db,
      req.session!,
      batchPayloads,
      'TASK_BATCH_CREATED',
      `Split ${projectLabel} into ${batchPayloads.length} role-based task(s)`
    );

    res.status(201).json({ tasks: created, assignedCount: created.length });
  });

  app.patch('/api/tasks/:id/progress', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (req.session!.role === UserRole.EMPLOYEE) {
      if (!db.roleControls.employee.canUpdateTaskProgress) {
        res.status(403).json({ error: 'Task progress updates are currently disabled by the Developer.' });
        return;
      }
      if (task.assignedToId !== req.session!.userId) {
        res.status(403).json({ error: 'You can only update your own assigned tasks.' });
        return;
      }
    }

    const { progressPercent, note, submitForReview } = safeBody<{
      progressPercent?: number;
      note?: string;
      submitForReview?: boolean;
    }>(req);

    const pct = typeof progressPercent === 'number' ? Math.max(0, Math.min(100, Math.round(progressPercent))) : task.progressPercent;
    const now = new Date().toISOString();

    if (!task.startedAt && pct > 0) {
      task.startedAt = now;
    }
    task.progressPercent = submitForReview ? 100 : pct;
    if (typeof note === 'string' && note.trim()) {
      task.latestEmployeeNote = note.trim().slice(0, 600);
    }

    let actionLabel = `Progress Updated to ${task.progressPercent}%`;
    if (submitForReview || task.progressPercent === 100) {
      const wasCorrection = task.status === TaskStatus.CORRECTION_REQUESTED;
      task.status = wasCorrection ? TaskStatus.RESUBMITTED : TaskStatus.SUBMITTED;
      task.submittedAt = now;
      actionLabel = wasCorrection ? 'Correction Resubmitted (100%)' : 'Submitted for Review (100%)';
    } else if (task.status === TaskStatus.ASSIGNED && task.progressPercent > 0) {
      task.status = TaskStatus.IN_PROGRESS;
    }

    if (!Array.isArray(task.history)) task.history = [];
    task.history.unshift({
      id: `h-${Date.now()}`,
      timestamp: now,
      actorName: req.session!.name,
      actorRole: req.session!.role,
      action: actionLabel,
      note: task.latestEmployeeNote,
    });

    saveDb(db);
    appendAudit(req.session!, 'TASK_PROGRESS', `task:${task.id}`, `${actionLabel} on "${task.title}"`);
    broadcastEvent('task:updated', task);

    pushNotification({
      type: task.status === TaskStatus.SUBMITTED || task.status === TaskStatus.RESUBMITTED ? 'task_submitted' : 'task_progress',
      title:
        task.status === TaskStatus.RESUBMITTED
          ? 'Correction Resubmitted'
          : task.status === TaskStatus.SUBMITTED
            ? 'Task Completed & Submitted'
            : 'Task Progress Updated',
      message: `${req.session!.name} updated "${task.title}" to ${task.progressPercent}% (${task.status.replace('_', ' ')}).`,
      targetRoles: [UserRole.ADMIN, UserRole.DEVELOPER],
      relatedId: task.id,
    });

    let idleAlertSent = false;
    if (task.status === TaskStatus.SUBMITTED || task.status === TaskStatus.RESUBMITTED) {
      idleAlertSent = notifyLeadershipIfEmployeeIdle(db, task.assignedToId, task.title);
    }

    res.json({ task, idleAlertSent });
  });

  app.patch(
    '/api/tasks/:id/review',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canReviewProjects) {
        res.status(403).json({ error: 'Project reviews are currently disabled for Admins by the Developer.' });
        return;
      }
      const task = db.tasks.find((t) => t.id === req.params.id);
      if (!task) {
        res.status(404).json({ error: 'Task not found.' });
        return;
      }

      const { decision, feedback } = safeBody<{
        decision?: ReviewDecision;
        feedback?: string;
      }>(req);

      if (!decision || !Object.values(ReviewDecision).includes(decision)) {
        res.status(400).json({ error: 'Review decision must be approved, correction, or trash.' });
        return;
      }

      const cleanFeedback = typeof feedback === 'string' ? feedback.trim().slice(0, 600) : '';
      if (decision === ReviewDecision.CORRECTION && !cleanFeedback) {
        res.status(400).json({ error: 'Please include brief correction instructions for the employee.' });
        return;
      }

      const now = new Date().toISOString();
      task.reviewDecision = decision;
      task.reviewFeedback = cleanFeedback || (decision === ReviewDecision.APPROVED ? 'Approved by management.' : 'Moved to trash.');

      if (decision === ReviewDecision.APPROVED) {
        task.status = TaskStatus.APPROVED;
        task.completedAt = now;
        task.progressPercent = 100;
      } else if (decision === ReviewDecision.CORRECTION) {
        task.status = TaskStatus.CORRECTION_REQUESTED;
        task.progressPercent = Math.min(task.progressPercent, 85);
      } else {
        task.status = TaskStatus.TRASHED;
      }

      if (!Array.isArray(task.history)) task.history = [];
      task.history.unshift({
        id: `h-${Date.now()}`,
        timestamp: now,
        actorName: req.session!.name,
        actorRole: req.session!.role,
        action: `Review: ${decision.toUpperCase()}`,
        note: task.reviewFeedback,
      });

      saveDb(db);
      appendAudit(req.session!, 'TASK_REVIEWED', `task:${task.id}`, `Marked "${task.title}" as ${decision.toUpperCase()}`);
      broadcastEvent('task:updated', task);

      pushNotification({
        type: 'task_reviewed',
        title: `Project Marked ${decision === ReviewDecision.APPROVED ? 'Approved' : decision === ReviewDecision.CORRECTION ? 'for Correction' : 'Trash'}`,
        message: `${req.session!.name} reviewed "${task.title}": ${task.reviewFeedback}`,
        targetRoles: [UserRole.EMPLOYEE],
        targetUserId: task.assignedToId,
        relatedId: task.id,
      });

      let idleAlertSent = false;
      if (decision === ReviewDecision.APPROVED || decision === ReviewDecision.TRASH) {
        idleAlertSent = notifyLeadershipIfEmployeeIdle(db, task.assignedToId, task.title);
      }

      res.json({ task, idleAlertSent });
    }
  );

  app.delete(
    '/api/tasks/trash/empty',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canDeleteProjects) {
        res.status(403).json({ error: 'Project deletion is currently disabled for Admins by the Developer.' });
        return;
      }
      const trashedCount = db.tasks.filter((t) => t.status === TaskStatus.TRASHED).length;
      if (trashedCount === 0) {
        res.json({ deletedCount: 0 });
        return;
      }
      db.tasks = db.tasks.filter((t) => t.status !== TaskStatus.TRASHED);
      saveDb(db);
      appendAudit(
        req.session!,
        'TRASH_EMPTIED',
        'tasks:trash',
        `Permanently removed ${trashedCount} trashed project(s)`
      );
      broadcastEvent('task:updated', { emptiedTrashCount: trashedCount });
      res.json({ deletedCount: trashedCount });
    }
  );

  app.delete(
    '/api/tasks/:id',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canDeleteProjects) {
        res.status(403).json({ error: 'Project deletion is currently disabled for Admins by the Developer.' });
        return;
      }
      const index = db.tasks.findIndex((t) => t.id === req.params.id);
      if (index === -1) {
        res.status(404).json({ error: 'Project task not found.' });
        return;
      }
      const [removed] = db.tasks.splice(index, 1);
      saveDb(db);
      appendAudit(req.session!, 'TASK_DELETED', `task:${removed.id}`, `Permanently deleted project "${removed.title}"`);
      broadcastEvent('task:updated', { deletedTaskId: removed.id });
      res.json({ deleted: true, id: removed.id });
    }
  );

  // Unlimited multi-file streaming upload (any file type, no count limit, no size limit)
  app.post(
    '/api/tasks/:id/attachments/upload',
    requireAuth,
    handleUnlimitedUpload,
    (req: AuthedRequest, res) => {
      const db = loadDb();
      const task = db.tasks.find((t) => t.id === req.params.id);
      const uploadedFiles = (req.files as Express.Multer.File[] | undefined) || [];

      const cleanupTempFiles = () => {
        for (const f of uploadedFiles) {
          try {
            if (f.path && fs.existsSync(f.path)) fs.unlinkSync(f.path);
          } catch {
            // Ignore cleanup failure
          }
        }
      };

      if (!task) {
        cleanupTempFiles();
        res.status(404).json({ error: 'Task not found.' });
        return;
      }
      if (req.session!.role === UserRole.EMPLOYEE) {
        if (!db.roleControls.employee.canUploadAttachments) {
          cleanupTempFiles();
          res.status(403).json({ error: 'File and image uploads are currently disabled by the Developer.' });
          return;
        }
        if (task.assignedToId !== req.session!.userId) {
          cleanupTempFiles();
          res.status(403).json({ error: 'You can only attach files to your own tasks.' });
          return;
        }
      }

      if (uploadedFiles.length === 0) {
        res.status(400).json({ error: 'Please select at least one file to upload.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const hierarchy = resolveEmployeeDateProjectPath(
        req.session!.name,
        typeof req.body?.projectFolder === 'string' && req.body.projectFolder.trim()
          ? req.body.projectFolder.trim()
          : task.clientOrProject,
        task.title
      );
      const projectFolder = hierarchy.projectFolder;
      const dateFolder = hierarchy.dateFolder;
      const parentPath = hierarchy.fullPath;

      if (!Array.isArray(task.attachments)) task.attachments = [];
      if (!Array.isArray(task.history)) task.history = [];

      const createdAttachments: TaskAttachment[] = [];
      for (const file of uploadedFiles) {
        const mimeType = file.mimetype || 'application/octet-stream';
        const attachment: TaskAttachment = {
          id: `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          fileName: path.basename(file.originalname || file.filename).slice(0, 180),
          storedName: path.basename(file.filename),
          mimeType,
          sizeBytes: file.size,
          uploadedBy: req.session!.userId,
          uploadedByName: req.session!.name,
          uploadedAt: nowIso,
          isImage: mimeType.startsWith('image/'),
          storageProvider: 'local',
          driveProjectFolder: projectFolder,
          driveDateFolder: dateFolder,
          driveParentPath: parentPath,
        };
        createdAttachments.push(attachment);
        task.attachments.unshift(attachment);
      }

      task.history.unshift({
        id: `h-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        timestamp: nowIso,
        actorName: req.session!.name,
        actorRole: req.session!.role,
        action:
          createdAttachments.length === 1
            ? `Uploaded File: ${createdAttachments[0].fileName}`
            : `Uploaded ${createdAttachments.length} Files`,
        note: parentPath,
      });

      saveDb(db);
      appendAudit(
        req.session!,
        'FILES_UPLOADED',
        `task:${task.id}`,
        `Uploaded ${createdAttachments.length} file(s) to "${task.title}" (${parentPath})`
      );
      broadcastEvent('task:updated', task);
      pushNotification({
        type: 'task_progress',
        title: 'New Deliverables Uploaded',
        message: `${req.session!.name} uploaded ${createdAttachments.length} file(s) to "${task.title}".`,
        targetRoles: [UserRole.ADMIN, UserRole.DEVELOPER],
        relatedId: task.id,
      });

      res.status(201).json({ attachments: createdAttachments, task });
    }
  );

  // Register metadata for file(s) uploaded directly to Google Drive by the browser
  app.post('/api/tasks/:id/attachments/drive', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (req.session!.role === UserRole.EMPLOYEE) {
      if (!db.roleControls.employee.canUploadAttachments) {
        res.status(403).json({ error: 'File and image uploads are currently disabled by the Developer.' });
        return;
      }
      if (task.assignedToId !== req.session!.userId) {
        res.status(403).json({ error: 'You can only attach files to your own tasks.' });
        return;
      }
    }

    const body = safeBody<{
      files?: Array<{
        fileName?: string;
        mimeType?: string;
        sizeBytes?: number;
        driveFileId?: string;
        driveFolderId?: string;
        driveProjectFolder?: string;
        driveDateFolder?: string;
        driveParentPath?: string;
        driveWebViewLink?: string;
      }>;
    }>(req);

    const incoming = Array.isArray(body?.files) ? body.files : [];
    if (incoming.length === 0) {
      res.status(400).json({ error: 'At least one Google Drive file entry is required.' });
      return;
    }

    if (!Array.isArray(task.attachments)) task.attachments = [];
    if (!Array.isArray(task.history)) task.history = [];

    const nowIso = new Date().toISOString();
    const defaultHierarchy = resolveEmployeeDateProjectPath(
      req.session!.name,
      task.clientOrProject,
      task.title
    );
    const createdAttachments: TaskAttachment[] = [];

    for (const item of incoming) {
      if (!item || !isValidDriveId(item.driveFileId)) {
        res.status(400).json({ error: 'Invalid Google Drive file ID supplied.' });
        return;
      }
      const cleanName = path.basename(String(item.fileName || 'deliverable')).slice(0, 180);
      const mimeType = String(item.mimeType || 'application/octet-stream').slice(0, 160);
      const sizeBytes = Number.isFinite(Number(item.sizeBytes)) ? Math.max(0, Number(item.sizeBytes)) : 0;
      const projectFolder = sanitizeDriveFolderName(item.driveProjectFolder || defaultHierarchy.projectFolder);
      const dateFolder = sanitizeDriveFolderName(item.driveDateFolder || defaultHierarchy.dateFolder);
      const rawParentSegments =
        typeof item.driveParentPath === 'string' && item.driveParentPath.trim()
          ? item.driveParentPath
              .split('/')
              .map((seg) => sanitizeDriveFolderName(seg))
              .filter(Boolean)
          : [];
      const parentPath =
        rawParentSegments.length > 0
          ? rawParentSegments.join(' / ')
          : `${defaultHierarchy.employeeFolder} / ${dateFolder} / ${projectFolder}`;
      const validFolderId = isValidDriveId(item.driveFolderId) ? item.driveFolderId.trim() : undefined;
      const safeLink =
        typeof item.driveWebViewLink === 'string' && item.driveWebViewLink.startsWith('https://drive.google.com/')
          ? item.driveWebViewLink.slice(0, 300)
          : `https://drive.google.com/file/d/${encodeURIComponent(item.driveFileId.trim())}/view`;

      const attachment: TaskAttachment = {
        id: `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        fileName: cleanName,
        storedName: `drive-${item.driveFileId.trim()}`,
        mimeType,
        sizeBytes,
        uploadedBy: req.session!.userId,
        uploadedByName: req.session!.name,
        uploadedAt: nowIso,
        isImage: mimeType.startsWith('image/'),
        storageProvider: 'google_drive',
        driveFileId: item.driveFileId.trim(),
        driveFolderId: validFolderId,
        driveProjectFolder: projectFolder,
        driveDateFolder: dateFolder,
        driveParentPath: parentPath,
        driveWebViewLink: safeLink,
      };
      createdAttachments.push(attachment);
      task.attachments.unshift(attachment);
    }

    task.history.unshift({
      id: `h-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      timestamp: nowIso,
      actorName: req.session!.name,
      actorRole: req.session!.role,
      action:
        createdAttachments.length === 1
          ? `Uploaded to Google Drive: ${createdAttachments[0].fileName}`
          : `Uploaded ${createdAttachments.length} Files to Google Drive`,
      note: createdAttachments[0]?.driveParentPath || defaultHierarchy.fullPath,
    });

    saveDb(db);
    appendAudit(
      req.session!,
      'DRIVE_FILES_UPLOADED',
      `task:${task.id}`,
      `Uploaded ${createdAttachments.length} file(s) to Google Drive for "${task.title}"`
    );
    broadcastEvent('task:updated', task);
    pushNotification({
      type: 'task_progress',
      title: 'New Google Drive Deliverables',
      message: `${req.session!.name} uploaded ${createdAttachments.length} file(s) to Google Drive for "${task.title}".`,
      targetRoles: [UserRole.ADMIN, UserRole.DEVELOPER],
      relatedId: task.id,
    });

    res.status(201).json({ attachments: createdAttachments, task });
  });

  // Promote a locally stored task attachment into Google Drive storage after Drive sign-in
  app.post('/api/tasks/:id/attachments/:attachmentId/promote-drive', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (req.session!.role === UserRole.EMPLOYEE && task.assignedToId !== req.session!.userId) {
      res.status(403).json({ error: 'You can only move attachments on your own tasks.' });
      return;
    }

    if (!Array.isArray(task.attachments)) task.attachments = [];
    if (!Array.isArray(task.history)) task.history = [];
    const attachment = task.attachments.find((a) => a.id === req.params.attachmentId);
    if (!attachment) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const body = safeBody<{
      driveFileId?: string;
      driveFolderId?: string;
      driveProjectFolder?: string;
      driveDateFolder?: string;
      driveParentPath?: string;
      driveWebViewLink?: string;
      fileName?: string;
      mimeType?: string;
      sizeBytes?: number;
    }>(req);

    if (!isValidDriveId(body?.driveFileId)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID supplied.' });
      return;
    }

    const cleanDriveId = body.driveFileId.trim();
    const oldStoredName = attachment.storedName;
    const wasLocal = attachment.storageProvider !== 'google_drive';

    const defaultHierarchy = resolveEmployeeDateProjectPath(
      attachment.uploadedByName || task.assignedToName || req.session!.name,
      task.clientOrProject,
      task.title,
      new Date(attachment.uploadedAt || Date.now())
    );
    const projectFolder = sanitizeDriveFolderName(
      body.driveProjectFolder || attachment.driveProjectFolder || defaultHierarchy.projectFolder
    );
    const dateFolder = sanitizeDriveFolderName(
      body.driveDateFolder || attachment.driveDateFolder || defaultHierarchy.dateFolder
    );
    const rawParentSegments =
      typeof body.driveParentPath === 'string' && body.driveParentPath.trim()
        ? body.driveParentPath
            .split('/')
            .map((seg) => sanitizeDriveFolderName(seg))
            .filter(Boolean)
        : [];
    const parentPath =
      rawParentSegments.length > 0
        ? rawParentSegments.join(' / ')
        : attachment.driveParentPath || `${defaultHierarchy.employeeFolder} / ${dateFolder} / ${projectFolder}`;

    const validFolderId = isValidDriveId(body.driveFolderId) ? body.driveFolderId.trim() : undefined;
    const safeLink =
      typeof body.driveWebViewLink === 'string' && body.driveWebViewLink.startsWith('https://drive.google.com/')
        ? body.driveWebViewLink.slice(0, 300)
        : `https://drive.google.com/file/d/${encodeURIComponent(cleanDriveId)}/view`;

    attachment.storageProvider = 'google_drive';
    attachment.driveFileId = cleanDriveId;
    attachment.driveFolderId = validFolderId;
    attachment.driveProjectFolder = projectFolder;
    attachment.driveDateFolder = dateFolder;
    attachment.driveParentPath = parentPath;
    attachment.driveWebViewLink = safeLink;
    attachment.storedName = `drive-${cleanDriveId}`;
    if (typeof body.fileName === 'string' && body.fileName.trim()) {
      attachment.fileName = path.basename(body.fileName.trim()).slice(0, 180);
    }
    if (typeof body.mimeType === 'string' && body.mimeType.trim()) {
      attachment.mimeType = body.mimeType.trim().slice(0, 160);
    }
    if (Number.isFinite(Number(body.sizeBytes)) && Number(body.sizeBytes) > 0) {
      attachment.sizeBytes = Number(body.sizeBytes);
    }

    if (wasLocal && oldStoredName && !oldStoredName.startsWith('drive-')) {
      const safeBase = path.basename(oldStoredName);
      const resolved = path.resolve(UPLOADS_DIR, safeBase);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // Non-fatal: temporary local file cleanup failure
        }
      }
    }

    task.history.unshift({
      id: `h-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorName: req.session!.name,
      actorRole: req.session!.role,
      action: `Moved to Google Drive: ${attachment.fileName}`,
      note: parentPath,
    });

    saveDb(db);
    appendAudit(
      req.session!,
      'LOCAL_FILE_MOVED_TO_DRIVE',
      `task:${task.id}`,
      `Moved locally uploaded "${attachment.fileName}" into Google Drive (${parentPath})`
    );
    broadcastEvent('task:updated', task);
    res.json({ attachment, task });
  });

  // Delete an attachment record (and remove local disk file)
  app.delete('/api/tasks/:id/attachments/:attachmentId', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (req.session!.role === UserRole.EMPLOYEE && task.assignedToId !== req.session!.userId) {
      res.status(403).json({ error: 'You can only remove attachments on your own tasks.' });
      return;
    }

    if (!Array.isArray(task.attachments)) task.attachments = [];
    const idx = task.attachments.findIndex((a) => a.id === req.params.attachmentId);
    if (idx === -1) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const [removed] = task.attachments.splice(idx, 1);
    if (removed.storageProvider !== 'google_drive' && removed.storedName) {
      const safeBase = path.basename(removed.storedName);
      const resolved = path.resolve(UPLOADS_DIR, safeBase);
      if (resolved.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolved)) {
        try {
          fs.unlinkSync(resolved);
        } catch {
          // Ignore file removal error
        }
      }
    }

    saveDb(db);
    appendAudit(
      req.session!,
      'ATTACHMENT_REMOVED',
      `task:${task.id}`,
      `Removed attachment "${removed.fileName}" from "${task.title}"`
    );
    broadcastEvent('task:updated', task);
    res.json({ deleted: true, attachment: removed, task });
  });

  // Backward-compatible base64 single-file route (no restrictive MIME or size caps)
  app.post('/api/tasks/:id/attachments', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const task = db.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (req.session!.role === UserRole.EMPLOYEE) {
      if (!db.roleControls.employee.canUploadAttachments) {
        res.status(403).json({ error: 'File and image uploads are currently disabled by the Developer.' });
        return;
      }
      if (task.assignedToId !== req.session!.userId) {
        res.status(403).json({ error: 'You can only attach files to your own tasks.' });
        return;
      }
    }

    const { fileName, mimeType, base64Data } = safeBody<{
      fileName?: string;
      mimeType?: string;
      base64Data?: string;
    }>(req);

    if (!fileName || !base64Data) {
      res.status(400).json({ error: 'fileName and base64Data are required.' });
      return;
    }

    const resolvedMime = mimeType || 'application/octet-stream';
    const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
    const buffer = Buffer.from(cleanBase64, 'base64');

    const ext = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 16) || '.bin';
    const storedName = `${crypto.randomUUID()}${ext}`;
    const resolvedTarget = path.resolve(UPLOADS_DIR, storedName);
    if (!resolvedTarget.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload destination.' });
      return;
    }

    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.writeFileSync(resolvedTarget, buffer);

    const dateFolder = formatDriveDateFolder(new Date());
    const parentPath = `${sanitizeDriveFolderName(req.session!.name)} / ${dateFolder}`;

    const attachment: TaskAttachment = {
      id: `att-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      fileName: path.basename(fileName).slice(0, 180),
      storedName,
      mimeType: resolvedMime,
      sizeBytes: buffer.length,
      uploadedBy: req.session!.userId,
      uploadedByName: req.session!.name,
      uploadedAt: new Date().toISOString(),
      isImage: resolvedMime.startsWith('image/'),
      storageProvider: 'local',
      driveDateFolder: dateFolder,
      driveParentPath: parentPath,
    };

    if (!Array.isArray(task.attachments)) task.attachments = [];
    if (!Array.isArray(task.history)) task.history = [];
    task.attachments.unshift(attachment);
    task.history.unshift({
      id: `h-${Date.now()}`,
      timestamp: attachment.uploadedAt,
      actorName: req.session!.name,
      actorRole: req.session!.role,
      action: `Attached File: ${attachment.fileName}`,
      note: parentPath,
    });

    saveDb(db);
    broadcastEvent('task:updated', task);
    res.status(201).json({ attachment, task });
  });

  app.get('/api/uploads/:storedName', (req, res) => {
    const token = extractBearer(req) || (typeof req.query.token === 'string' ? req.query.token : undefined);
    const session = verifySessionToken(token);
    if (!session) {
      res.status(401).json({ error: 'Authentication required to view attachment.' });
      return;
    }
    const safeBase = path.basename(req.params.storedName);
    const resolved = path.resolve(UPLOADS_DIR, safeBase);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }

    const db = loadDb();
    let matchedAttachment: TaskAttachment | undefined;
    for (const t of db.tasks) {
      const attachments = Array.isArray(t.attachments) ? t.attachments : [];
      const found = attachments.find((a) => a.storedName === safeBase);
      if (found) {
        // Ensure employee can only view files on their own tasks; Admin & Developer can view all
        if (session.role === UserRole.EMPLOYEE && t.assignedToId !== session.userId) {
          res.status(403).json({ error: 'You do not have permission to view this attachment.' });
          return;
        }
        matchedAttachment = found;
        break;
      }
    }

    if (matchedAttachment?.mimeType) {
      res.setHeader('Content-Type', matchedAttachment.mimeType);
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${(matchedAttachment?.fileName || safeBase).replace(/["\\\r\n]/g, '_')}"`
    );
    res.sendFile(resolved);
  });

  // =========================================================================
  // OFFICE CRM — ATTENDANCE LOGIN / LOGOFF TRACKING
  // =========================================================================
  app.get('/api/attendance', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const logs =
      req.session!.role === UserRole.EMPLOYEE
        ? db.attendanceLogs.filter((l) => l.userId === req.session!.userId)
        : db.attendanceLogs;
    res.json({ attendanceLogs: logs });
  });

  app.post('/api/attendance/clock-in', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.EMPLOYEE && !db.roleControls.employee.canClockAttendance) {
      res.status(403).json({ error: 'Shift login/logoff is currently disabled by the Developer.' });
      return;
    }
    const active = db.attendanceLogs.find((l) => l.userId === req.session!.userId && l.status === 'active');
    if (active) {
      res.status(409).json({ error: 'You are already logged in for work.', log: active });
      return;
    }
    const workMode = req.body?.workMode === 'remote' || req.body?.workMode === 'field' ? req.body.workMode : 'office';
    const now = new Date().toISOString();
    const log = {
      id: `att-${Date.now()}`,
      userId: req.session!.userId,
      userName: req.session!.name,
      date: now.slice(0, 10),
      loginTime: now,
      durationMinutes: 0,
      status: 'active' as const,
      workMode: workMode as 'office' | 'remote' | 'field',
    };
    db.attendanceLogs.unshift(log);
    saveDb(db);
    appendAudit(req.session!, 'WORK_CLOCK_IN', `attendance:${log.id}`, `${req.session!.name} clocked in (${workMode})`);
    broadcastEvent('attendance:updated', log, [UserRole.ADMIN, UserRole.DEVELOPER]);
    res.status(201).json({ log });
  });

  app.post('/api/attendance/clock-out', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.EMPLOYEE && !db.roleControls.employee.canClockAttendance) {
      res.status(403).json({ error: 'Shift login/logoff is currently disabled by the Developer.' });
      return;
    }
    const active = db.attendanceLogs.find((l) => l.userId === req.session!.userId && l.status === 'active');
    if (!active) {
      res.status(404).json({ error: 'No active work session found to log off.' });
      return;
    }
    const now = new Date().toISOString();
    active.logoffTime = now;
    active.status = 'completed';
    active.durationMinutes = Math.max(1, Math.round((Date.parse(now) - Date.parse(active.loginTime)) / 60000));
    saveDb(db);
    appendAudit(req.session!, 'WORK_CLOCK_OUT', `attendance:${active.id}`, `${req.session!.name} logged off (${active.durationMinutes}m)`);
    broadcastEvent('attendance:updated', active, [UserRole.ADMIN, UserRole.DEVELOPER]);
    res.json({ log: active });
  });

  app.get('/api/attendance/calendar', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const now = new Date();
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthParam = typeof req.query.month === 'string' && req.query.month.trim() ? req.query.month.trim() : defaultMonth;
    const { year, month } = parseMonthKey(monthParam);

    const requestedUserId =
      typeof req.query.userId === 'string' && req.query.userId.trim() ? req.query.userId.trim() : 'all';
    const effectiveEmployeeId =
      req.session!.role === UserRole.EMPLOYEE ? req.session!.userId : requestedUserId;

    const publicUsers = db.users.map(toPublicUser);
    const scopedUsers =
      req.session!.role === UserRole.EMPLOYEE
        ? publicUsers.filter((u) => u.id === req.session!.userId)
        : publicUsers;
    const scopedLogs =
      req.session!.role === UserRole.EMPLOYEE
        ? db.attendanceLogs.filter((l) => l.userId === req.session!.userId)
        : db.attendanceLogs;

    const report = buildMonthlyAttendanceCalendar({
      year,
      month,
      attendanceLogs: scopedLogs,
      users: scopedUsers,
      selectedEmployeeId: effectiveEmployeeId,
    });
    res.json({ report });
  });

  app.get('/api/attendance/calendar/export', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canExportReports) {
      res.status(403).json({ error: 'Report exports are currently disabled for Admins by the Developer.' });
      return;
    }

    const now = new Date();
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const monthParam = typeof req.query.month === 'string' && req.query.month.trim() ? req.query.month.trim() : defaultMonth;
    const { year, month } = parseMonthKey(monthParam);
    const requestedUserId =
      typeof req.query.userId === 'string' && req.query.userId.trim() ? req.query.userId.trim() : 'all';
    const effectiveEmployeeId =
      req.session!.role === UserRole.EMPLOYEE ? req.session!.userId : requestedUserId;

    const publicUsers = db.users.map(toPublicUser);
    const scopedUsers =
      req.session!.role === UserRole.EMPLOYEE
        ? publicUsers.filter((u) => u.id === req.session!.userId)
        : publicUsers;
    const scopedLogs =
      req.session!.role === UserRole.EMPLOYEE
        ? db.attendanceLogs.filter((l) => l.userId === req.session!.userId)
        : db.attendanceLogs;

    const report = buildMonthlyAttendanceCalendar({
      year,
      month,
      attendanceLogs: scopedLogs,
      users: scopedUsers,
      selectedEmployeeId: effectiveEmployeeId,
    });
    const csv = generateAttendanceCalendarCsv(report);
    appendAudit(
      req.session!,
      'ATTENDANCE_CALENDAR_EXPORTED',
      `attendance:${report.monthKey}`,
      `Exported calendar attendance CSV for ${report.monthLabel}`
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="prosmack-attendance-${report.monthKey}.csv"`
    );
    res.send(csv);
  });

  // =========================================================================
  // PROSMACK AI — STREAMING WORKSPACE ASSISTANT, ATTENDANCE INSIGHTS & WRITING ASSIST
  // =========================================================================
  function buildProsmackAiSystemContext(session: SessionPayload, scope?: string): string {
    const db = loadDb();
    const isEmployee = session.role === UserRole.EMPLOYEE;
    const scopedTasks = (isEmployee
      ? db.tasks.filter((t) => t.assignedToId === session.userId)
      : db.tasks
    ).filter((t) => t.status !== TaskStatus.TRASHED);

    const scopedLogs = isEmployee
      ? db.attendanceLogs.filter((l) => l.userId === session.userId)
      : db.attendanceLogs;

    const scopedReports = isEmployee
      ? db.dailyReports.filter((r) => r.userId === session.userId)
      : db.dailyReports;

    const now = new Date();
    const publicUsers = db.users.map(toPublicUser);
    const calReport = buildMonthlyAttendanceCalendar({
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      attendanceLogs: scopedLogs,
      users: isEmployee ? publicUsers.filter((u) => u.id === session.userId) : publicUsers,
      selectedEmployeeId: isEmployee ? session.userId : 'all',
    });

    const taskSnapshot = scopedTasks
      .slice(0, 10)
      .map(
        (t) =>
          `- [${t.id}] "${t.title}" (${t.clientOrProject}) | ${t.assignedToName} | ${t.status} | ${t.progressPercent}% | Due ${t.dueDate}`
      )
      .join('\n');

    const attSnapshot = calReport.employeeSummary
      .slice(0, 12)
      .map(
        (e) =>
          `- ${e.userName}: ${e.presentDays}P/${e.halfDays}H/${e.absentDays}A | ${e.totalHours}h (${e.attendanceRatePercent}%)`
      )
      .join('\n');

    const reportSnapshot = scopedReports
      .slice(0, 4)
      .map((r) => `- ${r.date} ${r.userName} (${r.overallProgressPercent}%): ${r.updatedStatus}`)
      .join('\n');

    const newsSnapshot = db.newsArticles
      .slice(0, 5)
      .map((n) => `- [${n.category}] ${n.headline} (${n.source})`)
      .join('\n');

    return `You are Prosmack AI, the fast integrated executive assistant inside the Prosmack Office CRM & Intelligence Newsroom platform.
Current User: ${session.name} (Role: ${session.role.toUpperCase()}). Active Panel: ${scope || 'general'}. Date: ${now.toISOString().slice(0, 10)}.

Be crisp, fast, structured, and directly grounded in the live workspace data below. Never invent tasks, employees, or metrics. Keep replies concise and scannable with short bullet points when useful.

LIVE TASKS (${scopedTasks.length} active):
${taskSnapshot || 'No active tasks.'}

ATTENDANCE (${calReport.monthLabel}: ${calReport.attendanceRatePercent}%, ${calReport.totalHours}h):
${attSnapshot || 'No attendance logs.'}

RECENT DAILY REPORTS:
${reportSnapshot || 'No recent reports.'}

LATEST NEWSROOM HEADLINES:
${newsSnapshot || 'No newsroom articles yet.'}`;
  }

  app.post('/api/ai/chat/stream', requireAuth, async (req: AuthedRequest, res) => {
    const { messages, scope } = safeBody<{
      messages?: Array<{ role: 'user' | 'model'; text: string }>;
      scope?: string;
    }>(req);
    if (!Array.isArray(messages) || messages.length === 0) {
      res.status(400).json({ error: 'Please provide at least one message.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
      }
    });

    try {
      const systemContext = buildProsmackAiSystemContext(req.session!, scope);
      const result = await streamProsmackAiChat({
        messages,
        systemContext,
        onDelta: (delta) => {
          if (!closed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ delta })}\n\n`);
          }
        },
      });
      appendAudit(req.session!, 'PROSMACK_AI_CHAT', `ai:${scope || 'general'}`, 'Queried Prosmack AI Assistant');
      if (!closed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ done: true, model: result.model })}\n\n`);
        res.end();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prosmack AI request failed.';
      if (!closed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const { messages, scope } = safeBody<{
        messages?: Array<{ role: 'user' | 'model'; text: string }>;
        scope?: string;
      }>(req);
      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'Please provide at least one message.' });
        return;
      }

      const systemContext = buildProsmackAiSystemContext(req.session!, scope);
      const result = await runProsmackAiChat({ messages, systemContext });
      appendAudit(req.session!, 'PROSMACK_AI_CHAT', `ai:${scope || 'general'}`, 'Queried Prosmack AI Assistant');
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prosmack AI request failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/attendance-insights', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const db = loadDb();
      const now = new Date();
      const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const monthParam =
        typeof req.body?.month === 'string' && req.body.month.trim() ? req.body.month.trim() : defaultMonth;
      const { year, month } = parseMonthKey(monthParam);
      const requestedUserId =
        typeof req.body?.userId === 'string' && req.body.userId.trim() ? req.body.userId.trim() : 'all';
      const effectiveEmployeeId =
        req.session!.role === UserRole.EMPLOYEE ? req.session!.userId : requestedUserId;

      const publicUsers = db.users.map(toPublicUser);
      const scopedUsers =
        req.session!.role === UserRole.EMPLOYEE
          ? publicUsers.filter((u) => u.id === req.session!.userId)
          : publicUsers;
      const scopedLogs =
        req.session!.role === UserRole.EMPLOYEE
          ? db.attendanceLogs.filter((l) => l.userId === req.session!.userId)
          : db.attendanceLogs;

      const report = buildMonthlyAttendanceCalendar({
        year,
        month,
        attendanceLogs: scopedLogs,
        users: scopedUsers,
        selectedEmployeeId: effectiveEmployeeId,
      });

      const targetUser =
        effectiveEmployeeId === 'all'
          ? 'All Employees'
          : scopedUsers.find((u) => u.id === effectiveEmployeeId)?.name || 'Employee';

      const compactSummary = {
        month: report.monthLabel,
        workingDaysElapsed: report.workingDaysElapsed,
        totalWorkingDaysInMonth: report.totalWorkingDaysInMonth,
        attendanceRatePercent: report.attendanceRatePercent,
        totalHours: report.totalHours,
        avgHoursPerShift: report.avgHoursPerShift,
        workModeSplit: {
          office: report.officeShifts,
          remote: report.remoteShifts,
          field: report.fieldShifts,
        },
        employeeSummary: report.employeeSummary,
      };

      const insights = await generateAttendanceCalendarInsights({
        monthLabel: report.monthLabel,
        scopeLabel: targetUser,
        summaryJson: JSON.stringify(compactSummary, null, 2),
      });

      appendAudit(
        req.session!,
        'PROSMACK_ATTENDANCE_INSIGHTS',
        `attendance:${report.monthKey}`,
        `Generated Prosmack AI attendance insights for ${report.monthLabel} (${targetUser})`
      );
      res.json({ insights });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate Prosmack AI attendance insights.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/task-assist', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const db = loadDb();
      const mode = req.body?.mode === 'daily_report' ? 'daily_report' : 'task_brief';

      if (mode === 'task_brief') {
        if (req.session!.role === UserRole.EMPLOYEE) {
          res.status(403).json({ error: 'Only Admin or Developer can generate task briefs.' });
          return;
        }
        const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
        const client = typeof req.body?.client === 'string' ? req.body.client.trim() : '';
        if (!title) {
          res.status(400).json({ error: 'Enter a task title first so Prosmack AI can draft the brief.' });
          return;
        }
        const suggestion = await assistCrmWriting({
          mode: 'task_brief',
          title,
          client,
          contextSummary: `Agency branding, operations, and client delivery workspace (Prosmack).`,
        });
        res.json({ suggestion });
        return;
      }

      const myTasks = db.tasks.filter(
        (t) => t.assignedToId === req.session!.userId && t.status !== TaskStatus.TRASHED
      );
      const myShift = db.attendanceLogs.find(
        (l) => l.userId === req.session!.userId && l.date === new Date().toISOString().slice(0, 10)
      );
      const contextSummary = [
        `Employee: ${req.session!.name}`,
        myShift ? `Today's Shift: ${myShift.workMode} (${myShift.status})` : 'Today Shift: Not clocked in yet',
        'Assigned Tasks:',
        ...myTasks.map(
          (t) =>
            `- ${t.title} (${t.clientOrProject}): ${t.progressPercent}% | Status: ${t.status}${t.latestEmployeeNote ? ` | Note: ${t.latestEmployeeNote}` : ''}`
        ),
      ].join('\n');

      const suggestion = await assistCrmWriting({
        mode: 'daily_report',
        contextSummary,
      });
      res.json({ suggestion });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prosmack AI writing assist failed.';
      res.status(502).json({ error: msg });
    }
  });

  app.post(
    '/api/ai/project-split',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    async (req: AuthedRequest, res) => {
      try {
        const db = loadDb();
        if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canAssignTasks) {
          res.status(403).json({ error: 'Task assignment is currently disabled for Admins by the Developer.' });
          return;
        }

        const { title, clientOrProject, description, priority, dueDate, autoAssign } = safeBody<{
          title?: string;
          clientOrProject?: string;
          description?: string;
          priority?: 'high' | 'medium' | 'low';
          dueDate?: string;
          autoAssign?: boolean;
        }>(req);

        const cleanTitle = typeof title === 'string' ? title.trim() : '';
        const cleanClient = typeof clientOrProject === 'string' ? clientOrProject.trim() : '';
        const cleanDesc = typeof description === 'string' ? description.trim() : '';
        const safePriority: 'high' | 'medium' | 'low' =
          priority === 'high' || priority === 'low' ? priority : 'medium';
        const safeDueDate =
          typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())
            ? dueDate.trim()
            : new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);

        if (!cleanTitle) {
          res.status(400).json({ error: 'Enter a project title so Prosmack AI can analyze and split it.' });
          return;
        }

        const activeEmployees = getActiveEmployees(db.users.map(toPublicUser));
        if (activeEmployees.length === 0) {
          res.status(400).json({
            error: 'Add at least one active employee with a role/designation before using AI role-based splitting.',
          });
          return;
        }

        const projectNameForCap = cleanClient || cleanTitle;
        const { raw, model } = await analyzeAndSplitProjectByRole({
          title: cleanTitle,
          clientOrProject: cleanClient || 'Prosmack Client',
          description: cleanDesc,
          dueDate: safeDueDate,
          priority: safePriority,
          employees: activeEmployees.map((e) => {
            const load = getEmployeeProjectLoad(e.id, db.tasks);
            const capCheck = canAssignProjectToEmployee({
              userId: e.id,
              userName: e.name,
              clientOrProject: projectNameForCap,
              taskTitle: cleanTitle,
              tasks: db.tasks,
            });
            return {
              id: e.id,
              name: e.name,
              designation: e.designation,
              department: e.department,
              activeProjectCount: load.activeProjectCount,
              atProjectLimit: !capCheck.allowed,
            };
          }),
        });

        const plan = normalizeAiSplitPlan(
          raw,
          activeEmployees,
          safeDueDate,
          safePriority,
          model,
          db.tasks,
          projectNameForCap
        );

        if (autoAssign && plan.subtasks.length > 0) {
          const createdTasks = createAssignedTasksBatch(
            db,
            req.session!,
            plan.subtasks.map((sub) => ({
              title: sub.title,
              description: `${sub.description}${sub.requiredRole ? `\n\n[Role: ${sub.requiredRole}]` : ''}`,
              clientOrProject: cleanClient || cleanTitle.slice(0, 100),
              priority: sub.priority,
              dueDate: sub.dueDate,
              assignedToId: sub.assignedToId,
              assignedToName: sub.assignedToName,
              historyNote: `AI Auto-Split (${sub.requiredRole}) • Due ${sub.dueDate}`,
            })),
            'TASK_AI_AUTO_SPLIT_ASSIGNED',
            `Prosmack AI split "${cleanTitle}" into ${plan.subtasks.length} role-matched task(s) and auto-assigned`
          );

          let scheduledBlocksCount = 0;
          if (req.body?.autoSchedule !== false) {
            try {
              const affectedIds = Array.from(new Set(createdTasks.map((t) => t.assignedToId)));
              const schedResult = await autoFixSchedulesForEmployees({
                db,
                session: req.session!,
                weekStart: getWeekStartIso(),
                employeeIds: affectedIds,
                focusNote: `Prioritize newly split deliverables for project "${cleanTitle}".`,
              });
              scheduledBlocksCount = schedResult.generatedBlocks.length;
            } catch {
              // Task assignment still succeeded even if auto-scheduling hits transient limit
            }
          }

          res.status(201).json({
            plan,
            createdTasks,
            assignedCount: createdTasks.length,
            scheduledBlocksCount,
          });
          return;
        }

        appendAudit(
          req.session!,
          'PROSMACK_AI_PROJECT_ANALYZED',
          `project:${cleanTitle.slice(0, 48)}`,
          `Prosmack AI analyzed "${cleanTitle}" (${plan.subtasks.length} split deliverables, ${plan.unfilledRoles.length} role gaps)`
        );

        res.json({ plan, createdTasks: [], assignedCount: 0 });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Prosmack AI project analysis failed.';
        res.status(502).json({ error: msg });
      }
    }
  );

  // =========================================================================
  // OFFICE CRM — AUTOMATED WEEK-BASED WORK SCHEDULING & LIVE PROGRESS
  // =========================================================================
  async function autoFixSchedulesForEmployees(params: {
    db: ReturnType<typeof loadDb>;
    session: SessionPayload;
    weekStart: string;
    employeeIds?: string[];
    focusNote?: string;
  }) {
    const { db, session, employeeIds, focusNote } = params;
    const normalizedWeekStart = getWeekStartIso(params.weekStart);
    const normalizedWeekEnd = getWeekEndIso(normalizedWeekStart);
    const weekDays = getWeekDays(normalizedWeekStart);
    const weekRangeLabel = formatWeekRangeLabel(normalizedWeekStart);

    const allActive = getActiveEmployees(db.users.map(toPublicUser));
    const scopedEmployees =
      employeeIds && employeeIds.length > 0
        ? allActive.filter((e) => employeeIds.includes(e.id))
        : allActive;

    if (scopedEmployees.length === 0) {
      throw new Error('No active employees found to build a weekly work schedule.');
    }

    const scopedIds = new Set(scopedEmployees.map((e) => e.id));
    const preservedBlocks = db.workSchedules.filter(
      (b) =>
        isDateInWorkWeek(b.date, normalizedWeekStart) &&
        scopedIds.has(b.userId) &&
        b.status === 'completed'
    );

    const openTasks = db.tasks.filter(
      (t) =>
        scopedIds.has(t.assignedToId) &&
        t.status !== TaskStatus.APPROVED &&
        t.status !== TaskStatus.TRASHED
    );

    const { scheduleSummary, blocks: rawBlocks, model } = await generateAiWorkSchedule({
      weekStart: normalizedWeekStart,
      weekEnd: normalizedWeekEnd,
      weekDays: weekDays.map((d) => ({ date: d.date, dayName: d.dayName })),
      focusNote,
      employees: scopedEmployees.map((emp) => ({
        id: emp.id,
        name: emp.name,
        designation: emp.designation,
        department: emp.department,
        tasks: openTasks
          .filter((t) => t.assignedToId === emp.id)
          .slice(0, 8)
          .map((t) => ({
            id: t.id,
            title: t.title,
            clientOrProject: t.clientOrProject,
            priority: t.priority,
            dueDate: t.dueDate,
            progressPercent: t.progressPercent,
            status: t.status,
          })),
        preservedSlots: preservedBlocks
          .filter((b) => b.userId === emp.id)
          .map((b) => ({
            date: b.date,
            dayOfWeek: b.dayOfWeek || getDayNameForIsoDate(b.date),
            taskTitle: b.taskTitle,
          })),
      })),
    });

    const generatedBlocks = normalizeWeeklyScheduleBlocks({
      rawBlocks,
      employees: scopedEmployees,
      tasks: openTasks,
      weekStart: normalizedWeekStart,
      preservedBlocks,
    });

    // Replace non-completed blocks for the target workweek & scoped employees while preserving completed ones
    db.workSchedules = db.workSchedules.filter(
      (b) =>
        !(
          isDateInWorkWeek(b.date, normalizedWeekStart) &&
          scopedIds.has(b.userId) &&
          b.status !== 'completed'
        )
    );
    db.workSchedules.push(...generatedBlocks);
    db.workSchedules.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return a.userName.localeCompare(b.userName);
    });
    saveDb(db);

    appendAudit(
      session,
      'WEEKLY_SCHEDULE_AUTO_FIXED',
      `schedule:${normalizedWeekStart}`,
      `Auto-fixed ${generatedBlocks.length} weekly milestone(s) for ${scopedEmployees.length} employee(s) (Week of ${weekRangeLabel})`
    );

    broadcastEvent('schedule:updated', { weekStart: normalizedWeekStart, count: generatedBlocks.length });

    for (const emp of scopedEmployees) {
      const empCount = generatedBlocks.filter((b) => b.userId === emp.id).length;
      if (empCount > 0) {
        pushNotification({
          type: 'schedule_updated',
          title: 'Weekly Work Schedule Updated',
          message: `${session.name} updated your weekly schedule (${empCount} milestone${empCount === 1 ? '' : 's'}) for ${weekRangeLabel}.`,
          targetRoles: [UserRole.EMPLOYEE],
          targetUserId: emp.id,
          relatedId: normalizedWeekStart,
        });
      }
    }

    return { generatedBlocks, scheduleSummary, model, weekStart: normalizedWeekStart, weekEnd: normalizedWeekEnd };
  }

  app.get('/api/schedules', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const weekStartFilter =
      typeof req.query.weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.weekStart)
        ? getWeekStartIso(req.query.weekStart)
        : null;
    const dateFilter = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : null;
    const userFilter = typeof req.query.userId === 'string' && req.query.userId !== 'all'
      ? req.query.userId
      : null;

    let schedules = db.workSchedules;
    if (req.session!.role === UserRole.EMPLOYEE) {
      schedules = schedules.filter((b) => b.userId === req.session!.userId);
    } else if (userFilter) {
      schedules = schedules.filter((b) => b.userId === userFilter);
    }

    if (weekStartFilter) {
      schedules = schedules.filter((b) => isDateInWorkWeek(b.date, weekStartFilter));
    } else if (dateFilter) {
      schedules = schedules.filter((b) => b.date === dateFilter);
    }

    res.json({ schedules });
  });

  app.post(
    '/api/ai/schedule/auto-fix',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    async (req: AuthedRequest, res) => {
      try {
        const db = loadDb();
        const { weekStart, date, employeeId, focusNote } = safeBody<{
          weekStart?: string;
          date?: string;
          employeeId?: string;
          focusNote?: string;
        }>(req);

        const rawWeekSeed =
          typeof weekStart === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(weekStart.trim())
            ? weekStart.trim()
            : typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
              ? date.trim()
              : new Date().toISOString().slice(0, 10);

        const targetWeekStart = getWeekStartIso(rawWeekSeed);

        const employeeIds =
          typeof employeeId === 'string' && employeeId.trim() && employeeId !== 'all'
            ? [employeeId.trim()]
            : undefined;

        const { generatedBlocks, scheduleSummary, model, weekStart: ws, weekEnd } =
          await autoFixSchedulesForEmployees({
            db,
            session: req.session!,
            weekStart: targetWeekStart,
            employeeIds,
            focusNote: typeof focusNote === 'string' ? focusNote.trim().slice(0, 300) : undefined,
          });

        const weekSchedules = db.workSchedules.filter((b) => isDateInWorkWeek(b.date, ws));
        res.status(201).json({
          schedules: weekSchedules,
          generatedBlocks,
          generatedCount: generatedBlocks.length,
          weekStart: ws,
          weekEnd,
          scheduleSummary,
          model,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to auto-fix weekly work schedule.';
        const statusCode = /No active employees/i.test(msg) ? 400 : 502;
        res.status(statusCode).json({ error: msg });
      }
    }
  );

  app.patch('/api/schedules/:id/progress', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const idx = db.workSchedules.findIndex((b) => b.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Schedule item not found.' });
      return;
    }

    const existing = db.workSchedules[idx];
    if (req.session!.role === UserRole.EMPLOYEE && existing.userId !== req.session!.userId) {
      res.status(403).json({ error: 'You can only update your own work schedule progress.' });
      return;
    }

    const { status, progressPercent, notes } = safeBody<{
      status?: WorkScheduleStatus;
      progressPercent?: number;
      notes?: string;
    }>(req);

    const updated = resolveScheduleProgressPatch(existing, {
      status,
      progressPercent,
      notes,
    });

    db.workSchedules[idx] = updated;
    saveDb(db);

    const dayLabel = updated.dayOfWeek || getDayNameForIsoDate(updated.date);
    appendAudit(
      req.session!,
      'SCHEDULE_PROGRESS_UPDATED',
      `schedule:${updated.id}`,
      `${req.session!.name} updated "${updated.taskTitle}" (${dayLabel} ${updated.date}) -> ${updated.status} (${updated.progressPercent}%)`
    );

    broadcastEvent('schedule:updated', updated);

    if (
      req.session!.role === UserRole.EMPLOYEE &&
      (updated.status === 'completed' || updated.status === 'blocked')
    ) {
      pushNotification({
        type: 'schedule_updated',
        title:
          updated.status === 'completed'
            ? 'Weekly Milestone Completed'
            : 'Weekly Schedule Blocker Flagged',
        message: `${req.session!.name} marked "${updated.taskTitle}" (${dayLabel}, ${updated.date}) as ${updated.status === 'completed' ? 'Completed (100%)' : 'Blocked'}.`,
        targetRoles: [UserRole.ADMIN, UserRole.DEVELOPER],
        relatedId: updated.id,
      });

      if (updated.status === 'completed') {
        const ws = getWeekStartIso(updated.date);
        const hasMoreIncompleteInWeek = db.workSchedules.some(
          (b) => b.userId === updated.userId && isDateInWorkWeek(b.date, ws) && b.status !== 'completed'
        );
        if (!hasMoreIncompleteInWeek) {
          notifyLeadershipIfEmployeeIdle(db, updated.userId, updated.taskTitle);
        }
      }
    }

    res.json({ block: updated });
  });

  app.delete(
    '/api/schedules/:id',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      const idx = db.workSchedules.findIndex((b) => b.id === req.params.id);
      if (idx === -1) {
        res.status(404).json({ error: 'Schedule block not found.' });
        return;
      }
      const [removed] = db.workSchedules.splice(idx, 1);
      saveDb(db);
      appendAudit(
        req.session!,
        'SCHEDULE_BLOCK_DELETED',
        `schedule:${removed.id}`,
        `Removed scheduled block "${removed.taskTitle}" for ${removed.userName}`
      );
      broadcastEvent('schedule:updated', { deletedId: removed.id });
      res.json({ deleted: true, id: removed.id });
    }
  );

  // =========================================================================
  // OFFICE CRM — POST-12 PM DAILY PROGRESS REPORTS
  // =========================================================================
  app.get('/api/daily-reports', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const reports =
      req.session!.role === UserRole.EMPLOYEE
        ? db.dailyReports.filter((r) => r.userId === req.session!.userId)
        : db.dailyReports;
    res.json({ reports, windowInfo: evaluateNoonReportWindow(new Date()) });
  });

  app.post('/api/daily-reports', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    if (req.session!.role === UserRole.EMPLOYEE && !db.roleControls.employee.canSubmitDailyReports) {
      res.status(403).json({ error: 'Daily progress report submission is currently disabled by the Developer.' });
      return;
    }
    const { updatedStatus, overallProgressPercent, briefDescription, additionalNotes, relatedTaskIds } = safeBody<{
      updatedStatus?: string;
      overallProgressPercent?: number;
      briefDescription?: string;
      additionalNotes?: string;
      relatedTaskIds?: string[];
    }>(req);

    const cleanStatus = typeof updatedStatus === 'string' ? updatedStatus.trim() : '';
    const cleanDesc = typeof briefDescription === 'string' ? briefDescription.trim() : '';

    if (!cleanStatus || !cleanDesc) {
      res.status(400).json({ error: 'Updated status and a brief progress description are required.' });
      return;
    }

    const pct =
      typeof overallProgressPercent === 'number'
        ? Math.max(0, Math.min(100, Math.round(overallProgressPercent)))
        : 50;
    const now = new Date();
    const windowInfo = evaluateNoonReportWindow(now);

    const report = {
      id: `rep-${Date.now()}`,
      userId: req.session!.userId,
      userName: req.session!.name,
      date: now.toISOString().slice(0, 10),
      submittedAt: now.toISOString(),
      updatedStatus: cleanStatus.slice(0, 140),
      overallProgressPercent: pct,
      briefDescription: cleanDesc.slice(0, 1200),
      additionalNotes: typeof additionalNotes === 'string' ? additionalNotes.trim().slice(0, 800) : '',
      relatedTaskIds: Array.isArray(relatedTaskIds) ? relatedTaskIds.slice(0, 10).map(String) : [],
      afterNoonSlot: windowInfo.isAfterNoon,
    };

    db.dailyReports.unshift(report);
    saveDb(db);
    appendAudit(req.session!, 'DAILY_REPORT_SUBMITTED', `report:${report.id}`, `Progress report (${pct}%): ${report.updatedStatus}`);
    broadcastEvent('report:created', report, [UserRole.ADMIN, UserRole.DEVELOPER]);

    pushNotification({
      type: 'daily_report',
      title: 'Daily Progress Report Filed',
      message: `${req.session!.name} reported ${pct}% progress — ${report.updatedStatus}`,
      targetRoles: [UserRole.ADMIN, UserRole.DEVELOPER],
      relatedId: report.id,
    });

    res.status(201).json({ report });
  });

  // =========================================================================
  // OFFICE CRM — ANALYTICS, EXPORTS, NOTIFICATIONS & AUDIT LOGS
  // =========================================================================
  app.get(
    '/api/analytics/monthly',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (_req, res) => {
      const db = loadDb();
      const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const analytics = computeMonthlyAnalytics(
        db.users.map(toPublicUser),
        db.tasks,
        db.attendanceLogs,
        monthLabel
      );
      res.json({ analytics });
    }
  );

  app.get(
    '/api/reports/export',
    requireAuth,
    requireRoles(UserRole.DEVELOPER, UserRole.ADMIN),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      if (req.session!.role === UserRole.ADMIN && !db.roleControls.admin.canExportReports) {
        res.status(403).json({ error: 'Report exports are currently disabled for Admins by the Developer.' });
        return;
      }
      const format = req.query.format === 'json' ? 'json' : 'csv';
      const monthLabel = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
      const analytics = computeMonthlyAnalytics(
        db.users.map(toPublicUser),
        db.tasks,
        db.attendanceLogs,
        monthLabel
      );

      appendAudit(req.session!, 'REPORT_EXPORTED', `export:${format}`, `Exported monthly CRM report (${format.toUpperCase()})`);

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', 'attachment; filename="prosmack-crm-report.json"');
        res.json({ exportedAt: new Date().toISOString(), analytics, tasks: db.tasks, dailyReports: db.dailyReports });
        return;
      }

      const csv = generateCrmCsvReport(db.tasks, analytics.employeePerformance);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="prosmack-crm-report.csv"');
      res.send(csv);
    }
  );

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const session = req.session!;
    const filtered = db.notifications.filter((n) => {
      if (session.role === UserRole.DEVELOPER) return true;
      if (Array.isArray(n.targetUserIds) && n.targetUserIds.includes(session.userId)) return true;
      if (n.targetUserId) return n.targetUserId === session.userId;
      return Array.isArray(n.targetRoles) && n.targetRoles.includes(session.role);
    });
    res.json({ notifications: filtered });
  });

  // Daily 12:00 PM project progress report alert check for employees (timezone-aware)
  app.post('/api/alerts/check-noon', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const session = req.session!;
    const rawTz = safeBody<{ tzOffsetMinutes?: unknown }>(req).tzOffsetMinutes;
    const tzOffsetMinutes =
      typeof rawTz === 'number' && Number.isFinite(rawTz) && Math.abs(rawTz) <= 840
        ? rawTz
        : -330; // Default IST (UTC+5:30)

    if (session.role !== UserRole.EMPLOYEE) {
      res.json({ isDueNow: false, hasSubmittedToday: false, alertedNow: false });
      return;
    }

    const existingAlertIds = db.notifications
      .filter((n) => n.type === 'noon_report_reminder' && n.relatedId)
      .map((n) => n.relatedId as string);

    const status = evaluateEmployeeNoonAlert({
      userId: session.userId,
      dailyReports: db.dailyReports,
      existingAlertRelatedIds: existingAlertIds,
      now: new Date(),
      tzOffsetMinutes,
    });

    let alertedNow = false;
    if (status.shouldAlert) {
      pushNotification(
        {
          type: 'noon_report_reminder',
          title: '12:00 PM Project Progress Report Alert',
          message: 'It is 12:00 PM — please submit your daily project progress report so Team Lead, Team Manager & Admin stay updated.',
          targetRoles: [UserRole.EMPLOYEE],
          targetUserId: session.userId,
          relatedId: status.dedupeKey,
        },
        { crmChanged: false }
      );
      alertedNow = true;
    }

    res.json({
      isDueNow: status.isDueNow,
      hasSubmittedToday: status.hasSubmittedToday,
      alertedNow,
      todayIso: status.todayIso,
    });
  });

  app.patch('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const uid = req.session!.userId;
    for (const n of db.notifications) {
      if (!Array.isArray(n.readBy)) n.readBy = [];
      if (!n.readBy.includes(uid)) {
        n.readBy.push(uid);
      }
    }
    saveDb(db);
    res.json({ ok: true });
  });

  app.get('/api/audit-logs', requireAuth, requireRoles(UserRole.DEVELOPER), (_req, res) => {
    const db = loadDb();
    res.json({
      auditLogs: db.auditLogs,
      stats: {
        usersCount: db.users.length,
        tasksCount: db.tasks.length,
        attendanceCount: db.attendanceLogs.length,
        reportsCount: db.dailyReports.length,
        newsCount: db.newsArticles.length,
        connectedClients: sockets.size,
      },
    });
  });

  // =========================================================================
  // PANEL 2 — PROSMACK INTELLIGENCE NEWSROOM
  // =========================================================================
  app.get('/api/news', requireAuth, (req, res) => {
    const db = loadDb();
    const category = typeof req.query.category === 'string' ? req.query.category : 'All';
    const language = typeof req.query.language === 'string' ? req.query.language : 'all';
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : 'All';
    const dedupe = req.query.dedupe !== 'false';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const parsedTz = typeof req.query.tzOffset === 'string' ? Number(req.query.tzOffset) : NaN;
    const tzOffsetMinutes = Number.isFinite(parsedTz) && Math.abs(parsedTz) <= 840 ? parsedTz : undefined;

    // Keep timezone-safe 2-day window stored on disk, accurately segregated into the 6 desks & deduplicated
    const now = new Date();
    const reclassified = reclassifyAndFilterArticles(
      db.newsArticles.filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
    ).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
    const cleanedStored = filterDuplicateHeadlines(reclassified).unique;

    const changed =
      cleanedStored.length !== db.newsArticles.length ||
      cleanedStored.some((item, idx) => db.newsArticles[idx]?.id !== item.id || db.newsArticles[idx]?.category !== item.category);
    if (changed) {
      db.newsArticles = cleanedStored;
      saveDb(db, { crmChanged: false });
    }

    // Filter strictly to caller's local Previous Day 12:00 AM -> Today 11:59 PM window
    let scoped = filterTodayAndYesterdayNews(cleanedStored, now, tzOffsetMinutes);
    if (language === 'en' || language === 'ta') {
      scoped = scoped.filter((a) => a.language === language);
    }
    if (source && source !== 'All') {
      scoped = scoped.filter((a) => a.source === source);
    }
    if (search) {
      scoped = scoped.filter(
        (a) =>
          a.headline.toLowerCase().includes(search) ||
          a.source.toLowerCase().includes(search) ||
          a.whyItMatters.toLowerCase().includes(search) ||
          a.businessOpportunity.toLowerCase().includes(search) ||
          a.tags.some((t) => t.toLowerCase().includes(search))
      );
    }

    let duplicatesRemoved = reclassified.length - cleanedStored.length;
    if (dedupe) {
      const resDedupe = filterDuplicateHeadlines(scoped);
      scoped = resDedupe.unique;
      duplicatesRemoved += resDedupe.removedCount;
    }

    // Compute accurate per-desk counts across the current language/source/search scope
    const categoryCounts: Record<string, number> = { All: scoped.length };
    for (const cat of Object.values(NewsCategory)) {
      categoryCounts[cat] = 0;
    }
    for (const item of scoped) {
      categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    }

    const items = category !== 'All' ? scoped.filter((a) => a.category === category) : scoped;

    const enriched = items.map((article) => ({
      ...article,
      matchedAlerts: matchKeywordAlerts(article, db.keywordAlerts).map((k) => k.keyword),
    }));

    const activeSources = Array.from(
      new Set([...ALL_NEWSPAPER_NAMES, ...cleanedStored.map((a) => a.source)])
    ).sort((a, b) => a.localeCompare(b));

    res.json({
      articles: enriched,
      duplicatesRemoved,
      totalRaw: items.length + duplicatesRemoved,
      sources: activeSources,
      categoryCounts,
    });
  });

  app.post('/api/news/ai-fetch', requireAuth, async (req: AuthedRequest, res) => {
    const { category, language, source } = safeBody<{
      category?: 'All' | NewsCategory;
      language?: 'all' | NewsLanguage;
      source?: string;
    }>(req);

    const validCategory: 'All' | NewsCategory =
      category && category !== 'All' && Object.values(NewsCategory).includes(category) ? category : 'All';
    const validLanguage: 'all' | NewsLanguage = language === 'en' || language === 'ta' ? language : 'all';
    const validSource = typeof source === 'string' && source.trim() ? source.trim() : 'All';

    try {
      const db = loadDb();
      const now = new Date();
      const { articles: directArticles, activePapers } = await fetchDirectNewspaperFeeds({
        category: validCategory,
        language: validLanguage,
        source: validSource,
      });

      const freshArticles = reclassifyAndFilterArticles(
        directArticles.filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
      );

      if (freshArticles.length > 0) {
        const existingDirect = reclassifyAndFilterArticles(
          db.newsArticles.filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
        );

        const seenUrls = new Set<string>();
        const combinedUniqueUrls = [...freshArticles, ...existingDirect]
          .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
          .filter((a) => {
            const key = a.originalUrl.toLowerCase();
            if (seenUrls.has(key)) return false;
            seenUrls.add(key);
            return true;
          });

        const merged = filterDuplicateHeadlines(combinedUniqueUrls).unique;
        db.newsArticles = capTwoDayArticles(merged, 1000, now);
        saveDb(db, { crmChanged: false });
        broadcastEvent('news:updated', { count: freshArticles.length, category: validCategory });

        const breaking = freshArticles.find((a) => a.isBreaking) || freshArticles[0];
        if (breaking) {
          pushNotification(
            {
              type: 'breaking_news',
              title: `${breaking.source} · ${breaking.category}`,
              message: breaking.headline,
              targetRoles: [UserRole.DEVELOPER, UserRole.ADMIN, UserRole.EMPLOYEE],
              relatedId: breaking.id,
            },
            { crmChanged: false }
          );
        }
      }

      res.status(201).json({ articles: freshArticles, activePapers });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to collect news directly from newspaper websites.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/news/briefings', requireAuth, (_req, res) => {
    const db = loadDb();
    res.json({ briefings: db.dailyBriefings });
  });

  app.post('/api/news/briefings/generate', requireAuth, async (req, res) => {
    const slot = req.body?.slot === 'evening_7pm' ? 'evening_7pm' : 'morning_7am';
    const language: NewsLanguage = req.body?.language === 'ta' ? 'ta' : 'en';
    try {
      const db = loadDb();
      const briefing = await generateDailyBriefing({
        slot,
        language,
        articles: db.newsArticles,
      });
      db.dailyBriefings = [briefing, ...db.dailyBriefings.filter((b) => !(b.slot === slot && b.language === language))].slice(0, 10);
      saveDb(db);
      res.status(201).json({ briefing });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to generate AI briefing.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/news/alerts', requireAuth, (_req, res) => {
    const db = loadDb();
    res.json({ alerts: db.keywordAlerts });
  });

  app.post('/api/news/alerts', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const { keyword, entityType } = safeBody<{
      keyword?: string;
      entityType?: 'politician' | 'party' | 'company' | 'industry';
    }>(req);
    const clean = typeof keyword === 'string' ? keyword.trim() : '';
    if (!clean) {
      res.status(400).json({ error: 'Keyword is required.' });
      return;
    }
    const validType: 'politician' | 'party' | 'company' | 'industry' =
      entityType === 'politician' || entityType === 'party' || entityType === 'company' ? entityType : 'industry';
    const alert = {
      id: `kw-${Date.now()}`,
      keyword: clean.slice(0, 60),
      entityType: validType,
      createdBy: req.session!.userId,
      createdAt: new Date().toISOString(),
    };
    db.keywordAlerts.unshift(alert);
    saveDb(db);
    res.status(201).json({ alert });
  });

  app.delete('/api/news/alerts/:id', requireAuth, (req, res) => {
    const db = loadDb();
    db.keywordAlerts = db.keywordAlerts.filter((a) => a.id !== req.params.id);
    saveDb(db);
    res.json({ ok: true });
  });

  app.get('/api/news/folders', requireAuth, (_req, res) => {
    const db = loadDb();
    res.json({ folders: db.researchFolders, savedArticles: db.savedArticles });
  });

  app.post('/api/news/folders', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    if (!name) {
      res.status(400).json({ error: 'Folder name is required.' });
      return;
    }
    const folder = {
      id: `fld-${Date.now()}`,
      name: name.slice(0, 60),
      description: description.slice(0, 180) || 'Curated intelligence archive.',
      ownerId: req.session!.userId,
      createdAt: new Date().toISOString(),
    };
    db.researchFolders.unshift(folder);
    saveDb(db);
    res.status(201).json({ folder });
  });

  app.post('/api/news/saved', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const { articleId, folderId } = safeBody<{ articleId?: string; folderId?: string }>(req);
    const article = db.newsArticles.find((a) => a.id === articleId);
    if (!article) {
      res.status(404).json({ error: 'Article not found.' });
      return;
    }
    const targetFolder = folderId || db.researchFolders[0]?.id || 'fld-1';
    const existing = db.savedArticles.find((s) => s.articleId === article.id && s.folderId === targetFolder);
    if (existing) {
      res.json({ saved: existing });
      return;
    }
    const record = {
      id: `sav-${Date.now()}`,
      articleId: article.id,
      folderId: targetFolder,
      ownerId: req.session!.userId,
      savedAt: new Date().toISOString(),
      offlineSnapshot: article,
    };
    db.savedArticles.unshift(record);
    saveDb(db);
    res.status(201).json({ saved: record });
  });

  app.delete('/api/news/saved/:id', requireAuth, (req, res) => {
    const db = loadDb();
    db.savedArticles = db.savedArticles.filter((s) => s.id !== req.params.id && s.articleId !== req.params.id);
    saveDb(db);
    res.json({ ok: true });
  });

  // Structured JSON error handler for all /api/* routes (prevents raw Express HTML 500s)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const errObj = err as { type?: string; status?: number; statusCode?: number; message?: string } | null;
    if (err instanceof SyntaxError && errObj?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    if (errObj?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload is too large.' });
      return;
    }
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message || 'File upload failed.' });
      return;
    }
    const statusCandidate = errObj?.statusCode ?? errObj?.status;
    const status =
      typeof statusCandidate === 'number' && statusCandidate >= 400 && statusCandidate < 600
        ? statusCandidate
        : 500;
    const msg =
      err instanceof Error && err.message
        ? err.message
        : 'Unexpected server error. Please try again.';
    console.error(`[API Error] ${req.method} ${req.originalUrl}:`, err);
    if (req.originalUrl.startsWith('/api')) {
      res.status(status).json({ error: msg });
      return;
    }
    res.status(status).send(msg);
  });

  return app;
}

async function startServer(): Promise<void> {
  process.on('unhandledRejection', (reason) => {
    console.error('[Prosmack UnhandledRejection]', reason);
  });
  process.on('uncaughtException', (err) => {
    console.error('[Prosmack UncaughtException]', err);
  });

  const app = createApp();

  // =========================================================================
  // VITE / STATIC FRONTEND + WEBSOCKET SERVER ON PORT 3000
  // =========================================================================
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    try {
      const parsedUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
      if (parsedUrl.pathname === '/ws') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    const entry: ConnectedSocket = { ws, session: null };
    sockets.add(entry);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const verified = verifySessionToken(msg.token);
          if (verified) {
            entry.session = verified;
            ws.send(JSON.stringify({ type: 'auth:ok', userId: verified.userId, role: verified.role }));
          } else {
            ws.send(JSON.stringify({ type: 'auth:error' }));
          }
        }
      } catch {
        // Ignore malformed ws messages
      }
    });

    ws.on('close', () => {
      sockets.delete(entry);
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // =========================================================================
  // AUTOMATED EVERY-MINUTE DIRECT NEWSPAPER WEBSITE COLLECTOR
  // =========================================================================
  let newsCollectorRunning = false;
  const runMinuteNewspaperSync = async () => {
    if (newsCollectorRunning) return;
    newsCollectorRunning = true;
    try {
      const db = loadDb();
      const now = new Date();
      const prunedExisting = filterDuplicateHeadlines(
        reclassifyAndFilterArticles(
          db.newsArticles.filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
        ).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      ).unique;
      const stalePruned = prunedExisting.length !== db.newsArticles.length;
      const freshItems = await collectMinuteNewspaperBatch({
        existingArticles: prunedExisting,
      });
      if (freshItems.length > 0 || stalePruned) {
        const dedupedCombined = filterDuplicateHeadlines(
          [...freshItems, ...prunedExisting].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
        ).unique;
        db.newsArticles = capTwoDayArticles(dedupedCombined, 1000, now);
        saveDb(db, { crmChanged: false });
        broadcastEvent('news:updated', { count: freshItems.length });

        const alertHit = freshItems.find(
          (item) => item.isBreaking || matchKeywordAlerts(item, db.keywordAlerts).length > 0
        );
        if (alertHit) {
          pushNotification(
            {
              type: 'breaking_news',
              title: `${alertHit.source} · ${alertHit.category}`,
              message: alertHit.headline,
              targetRoles: [UserRole.DEVELOPER, UserRole.ADMIN, UserRole.EMPLOYEE],
              relatedId: alertHit.id,
            },
            { crmChanged: false }
          );
        }
      }
    } catch {
      // Non-fatal: retry automatically on the next 60-second tick
    } finally {
      newsCollectorRunning = false;
    }
  };

  const runNoonReportReminderSweep = () => {
    try {
      const db = loadDb();
      const activeEmployees = getActiveEmployees(db.users.map(toPublicUser));
      if (activeEmployees.length === 0) return;
      const existingAlertIds = db.notifications
        .filter((n) => n.type === 'noon_report_reminder' && n.relatedId)
        .map((n) => n.relatedId as string);
      for (const emp of activeEmployees) {
        const check = evaluateEmployeeNoonAlert({
          userId: emp.id,
          dailyReports: db.dailyReports,
          existingAlertRelatedIds: existingAlertIds,
          now: new Date(),
          tzOffsetMinutes: -330, // IST 12:00 PM sweep
        });
        if (check.shouldAlert) {
          pushNotification(
            {
              type: 'noon_report_reminder',
              title: '12:00 PM Project Progress Report Alert',
              message: 'It is 12:00 PM — please submit your daily project progress report so Team Lead, Team Manager & Admin stay updated.',
              targetRoles: [UserRole.EMPLOYEE],
              targetUserId: emp.id,
              relatedId: check.dedupeKey,
            },
            { crmChanged: false }
          );
          existingAlertIds.push(check.dedupeKey);
        }
      }
    } catch {
      // Non-fatal background check
    }
  };

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Prosmack server listening on http://localhost:${PORT}`);
    // Sweep all verified newspaper websites shortly after boot, then poll every 60 seconds
    setTimeout(() => {
      void runMinuteNewspaperSync();
      runNoonReportReminderSweep();
    }, 1500);
    setInterval(() => {
      void runMinuteNewspaperSync();
      runNoonReportReminderSweep();
    }, 60_000);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start Prosmack server:', err);
    process.exit(1);
  });
}
