import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  AttendanceLog,
  AuditLogEntry,
  DailyProgressReport,
  DEFAULT_ROLE_CONTROLS,
  NotificationItem,
  RoleControls,
  TaskItem,
  UserAccount,
  WorkScheduleBlock,
} from '../types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export interface CloudStoredUser extends UserAccount {
  passwordHash: string;
}

export interface CloudWorkspaceSnapshot {
  savedAt: number;
  roleControls: RoleControls;
  users: CloudStoredUser[];
  tasks: TaskItem[];
  attendanceLogs: AttendanceLog[];
  dailyReports: DailyProgressReport[];
  notifications: NotificationItem[];
  auditLogs: AuditLogEntry[];
  workSchedules: WorkScheduleBlock[];
}

const BOOTSTRAPPED_ADMIN_EMAILS = new Set([
  'prosmacksubscriptions@gmail.com',
  'viswaviswa477@gmail.com',
]);
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const firebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const firestoreDatabaseId =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId || '(default)';
export const db = getFirestore(firebaseApp, firestoreDatabaseId);
export const auth = getAuth(firebaseApp);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function subscribeFirebaseUser(listener: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, listener);
}

export function isFirestoreAuthReady(): boolean {
  return Boolean(auth.currentUser && auth.currentUser.emailVerified);
}

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const str = typeof value === 'string' ? value : fallback;
  return str.slice(0, maxLen);
}

function isSafeDocId(id: unknown): id is string {
  return typeof id === 'string' && SAFE_ID_REGEX.test(id);
}

function buildCollectionQuery(collectionName: string, user: User) {
  const colRef = collection(db, collectionName);
  if (BOOTSTRAPPED_ADMIN_EMAILS.has(String(user.email || '').toLowerCase()) && user.emailVerified) {
    return colRef;
  }
  return query(colRef, where('updatedByUid', '==', user.uid));
}

function stripFirestoreMeta<T extends Record<string, unknown>>(docData: T): T {
  const copy = { ...docData };
  delete copy.updatedByUid;
  delete copy.updatedAt;
  return copy;
}

/**
 * Loads all persisted Prosmack CRM collections from Firebase Firestore.
 * Returns null if Firebase Auth is not connected or Firestore has not been seeded yet.
 */
export async function loadSnapshotFromFirestore(): Promise<CloudWorkspaceSnapshot | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return null;

  let usersDocs;
  try {
    usersDocs = await getDocs(buildCollectionQuery('crmUsers', user));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'crmUsers');
  }

  if (usersDocs.empty) {
    return null;
  }

  const users: CloudStoredUser[] = [];
  let maxSavedMs = 0;

  for (const snap of usersDocs.docs) {
    const raw = snap.data() as Record<string, unknown>;
    const ts = raw.updatedAt as { toMillis?: () => number } | undefined;
    if (ts?.toMillis) maxSavedMs = Math.max(maxSavedMs, ts.toMillis());

    let passwordHash = '';
    const credPath = `crmUsers/${snap.id}/credentials/auth`;
    try {
      const credSnap = await getDoc(doc(db, 'crmUsers', snap.id, 'credentials', 'auth'));
      if (credSnap.exists()) {
        const credData = credSnap.data() as { passwordHash?: string; updatedAt?: { toMillis?: () => number } };
        if (typeof credData.passwordHash === 'string') {
          passwordHash = credData.passwordHash;
        }
        if (credData.updatedAt?.toMillis) {
          maxSavedMs = Math.max(maxSavedMs, credData.updatedAt.toMillis());
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, credPath);
    }

    const baseUser = stripFirestoreMeta(raw) as unknown as UserAccount;
    users.push({
      ...baseUser,
      passwordHash,
    });
  }

  const fetchCollection = async <T>(name: string): Promise<T[]> => {
    try {
      const result = await getDocs(buildCollectionQuery(name, user));
      return result.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const ts = data.updatedAt as { toMillis?: () => number } | undefined;
        if (ts?.toMillis) maxSavedMs = Math.max(maxSavedMs, ts.toMillis());
        return stripFirestoreMeta(data) as unknown as T;
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, name);
    }
  };

  const [tasks, attendanceLogs, dailyReports, rawSchedules, notifications, auditLogs] =
    await Promise.all([
      fetchCollection<TaskItem>('crmTasks'),
      fetchCollection<AttendanceLog>('crmAttendance'),
      fetchCollection<DailyProgressReport>('crmDailyReports'),
      fetchCollection<WorkScheduleBlock & { updatedAtIso?: string }>('crmWorkSchedules'),
      fetchCollection<NotificationItem>('crmNotifications'),
      fetchCollection<AuditLogEntry>('crmAuditLogs'),
    ]);

  const workSchedules: WorkScheduleBlock[] = rawSchedules.map((s) => {
    const { updatedAtIso, ...rest } = s;
    return {
      ...rest,
      updatedAt: updatedAtIso || rest.createdAt || new Date().toISOString(),
    };
  });

  let roleControls: RoleControls = {
    admin: { ...DEFAULT_ROLE_CONTROLS.admin },
    employee: { ...DEFAULT_ROLE_CONTROLS.employee },
  };
  let exactSavedAtMs = 0;
  try {
    const cfgSnap = await getDoc(doc(db, 'crmConfig', 'roleControls'));
    if (cfgSnap.exists()) {
      const cfg = cfgSnap.data() as {
        admin?: Partial<RoleControls['admin']>;
        employee?: Partial<RoleControls['employee']>;
        crmSavedAtMs?: number;
        updatedAt?: { toMillis?: () => number };
      };
      if (typeof cfg.crmSavedAtMs === 'number' && Number.isFinite(cfg.crmSavedAtMs) && cfg.crmSavedAtMs > 0) {
        exactSavedAtMs = cfg.crmSavedAtMs;
      }
      if (cfg.updatedAt?.toMillis) {
        maxSavedMs = Math.max(maxSavedMs, cfg.updatedAt.toMillis());
      }
      roleControls = {
        admin: { ...DEFAULT_ROLE_CONTROLS.admin, ...(cfg.admin || {}) },
        employee: { ...DEFAULT_ROLE_CONTROLS.employee, ...(cfg.employee || {}) },
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'crmConfig/roleControls');
  }

  return {
    savedAt: exactSavedAtMs > 0 ? exactSavedAtMs : maxSavedMs || Date.now(),
    roleControls,
    users,
    tasks,
    attendanceLogs,
    dailyReports,
    notifications,
    auditLogs,
    workSchedules,
  };
}

/**
 * Commits the current Prosmack CRM snapshot into Firebase Firestore using
 * blueprint-validated payloads, atomic batches, and server timestamps.
 */
export async function syncSnapshotToFirestore(snapshot: CloudWorkspaceSnapshot): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;

  const uid = user.uid;
  const pendingOps: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  // 1. Role Controls
  pendingOps.push((batch) => {
    batch.set(doc(db, 'crmConfig', 'roleControls'), {
      id: 'roleControls',
      admin: {
        canAssignTasks: Boolean(snapshot.roleControls.admin.canAssignTasks),
        canReviewProjects: Boolean(snapshot.roleControls.admin.canReviewProjects),
        canDeleteProjects: Boolean(snapshot.roleControls.admin.canDeleteProjects),
        canManageEmployees: Boolean(snapshot.roleControls.admin.canManageEmployees),
        canExportReports: Boolean(snapshot.roleControls.admin.canExportReports),
        canAccessNewsroom: Boolean(snapshot.roleControls.admin.canAccessNewsroom),
      },
      employee: {
        canClockAttendance: Boolean(snapshot.roleControls.employee.canClockAttendance),
        canUpdateTaskProgress: Boolean(snapshot.roleControls.employee.canUpdateTaskProgress),
        canUploadAttachments: Boolean(snapshot.roleControls.employee.canUploadAttachments),
        canSubmitDailyReports: Boolean(snapshot.roleControls.employee.canSubmitDailyReports),
        canAccessNewsroom: Boolean(snapshot.roleControls.employee.canAccessNewsroom),
      },
      crmSavedAtMs:
        typeof snapshot.savedAt === 'number' && Number.isFinite(snapshot.savedAt) && snapshot.savedAt >= 0
          ? snapshot.savedAt
          : Date.now(),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });
  });

  // 2. CRM Users + Split Credentials
  const activeUserIds = new Set<string>();
  for (const u of snapshot.users) {
    if (!isSafeDocId(u.id)) continue;
    activeUserIds.add(u.id);
    const userPayload: Record<string, unknown> = {
      id: u.id,
      name: clampString(u.name, 120, 'User'),
      email: clampString(u.email, 160),
      role: u.role,
      department: clampString(u.department, 100),
      designation: clampString(u.designation, 100),
      active: Boolean(u.active),
      createdAt: clampString(u.createdAt, 64, new Date().toISOString()),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    if (u.driveFolderId) userPayload.driveFolderId = clampString(u.driveFolderId, 160);
    if (u.driveFolderName) userPayload.driveFolderName = clampString(u.driveFolderName, 160);
    if (u.driveFolderUrl) userPayload.driveFolderUrl = clampString(u.driveFolderUrl, 500);

    pendingOps.push((batch) => {
      batch.set(doc(db, 'crmUsers', u.id), userPayload);
      if (typeof u.passwordHash === 'string' && u.passwordHash.length >= 16) {
        batch.set(doc(db, 'crmUsers', u.id, 'credentials', 'auth'), {
          userId: u.id,
          passwordHash: clampString(u.passwordHash, 512),
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        });
      }
    });
  }

  // Delete removed users from Firestore so deletions also survive refresh
  try {
    const existingUsers = await getDocs(buildCollectionQuery('crmUsers', user));
    for (const snap of existingUsers.docs) {
      if (!activeUserIds.has(snap.id)) {
        pendingOps.push((batch) => {
          batch.delete(doc(db, 'crmUsers', snap.id, 'credentials', 'auth'));
          batch.delete(doc(db, 'crmUsers', snap.id));
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'crmUsers');
  }

  // 3. Tasks
  const activeTaskIds = new Set<string>();
  for (const t of snapshot.tasks) {
    if (!isSafeDocId(t.id) || !isSafeDocId(t.assignedToId) || !isSafeDocId(t.assignedById)) continue;
    activeTaskIds.add(t.id);
    const taskPayload: Record<string, unknown> = {
      id: t.id,
      title: clampString(t.title, 200, 'Task'),
      description: clampString(t.description, 2000),
      clientOrProject: clampString(t.clientOrProject, 160),
      priority: t.priority,
      assignedToId: t.assignedToId,
      assignedToName: clampString(t.assignedToName, 120),
      assignedById: t.assignedById,
      assignedByName: clampString(t.assignedByName, 120),
      assignedAt: clampString(t.assignedAt, 64),
      dueDate: clampString(t.dueDate, 32),
      progressPercent: Math.max(0, Math.min(100, Number(t.progressPercent) || 0)),
      status: t.status,
      attachments: Array.isArray(t.attachments) ? t.attachments.slice(0, 50) : [],
      history: Array.isArray(t.history) ? t.history.slice(-100) : [],
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    if (t.startedAt) taskPayload.startedAt = clampString(t.startedAt, 64);
    if (t.submittedAt) taskPayload.submittedAt = clampString(t.submittedAt, 64);
    if (t.completedAt) taskPayload.completedAt = clampString(t.completedAt, 64);
    if (t.reviewDecision) taskPayload.reviewDecision = t.reviewDecision;
    if (t.reviewFeedback) taskPayload.reviewFeedback = clampString(t.reviewFeedback, 2000);
    if (t.latestEmployeeNote) taskPayload.latestEmployeeNote = clampString(t.latestEmployeeNote, 2000);

    pendingOps.push((batch) => {
      batch.set(doc(db, 'crmTasks', t.id), taskPayload);
    });
  }

  try {
    const existingTasks = await getDocs(buildCollectionQuery('crmTasks', user));
    for (const snap of existingTasks.docs) {
      if (!activeTaskIds.has(snap.id)) {
        pendingOps.push((batch) => batch.delete(doc(db, 'crmTasks', snap.id)));
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'crmTasks');
  }

  // 4. Attendance
  for (const a of snapshot.attendanceLogs.slice(0, 200)) {
    if (!isSafeDocId(a.id) || !isSafeDocId(a.userId)) continue;
    const attPayload: Record<string, unknown> = {
      id: a.id,
      userId: a.userId,
      userName: clampString(a.userName, 120),
      date: clampString(a.date, 20),
      loginTime: clampString(a.loginTime, 64),
      durationMinutes: Math.max(0, Math.min(1440, Number(a.durationMinutes) || 0)),
      status: a.status,
      workMode: a.workMode,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    if (a.logoffTime) attPayload.logoffTime = clampString(a.logoffTime, 64);
    pendingOps.push((batch) => batch.set(doc(db, 'crmAttendance', a.id), attPayload));
  }

  // 5. Daily Reports
  for (const r of snapshot.dailyReports.slice(0, 150)) {
    if (!isSafeDocId(r.id) || !isSafeDocId(r.userId)) continue;
    pendingOps.push((batch) =>
      batch.set(doc(db, 'crmDailyReports', r.id), {
        id: r.id,
        userId: r.userId,
        userName: clampString(r.userName, 120),
        date: clampString(r.date, 20),
        submittedAt: clampString(r.submittedAt, 64),
        updatedStatus: clampString(r.updatedStatus, 160),
        overallProgressPercent: Math.max(0, Math.min(100, Number(r.overallProgressPercent) || 0)),
        briefDescription: clampString(r.briefDescription, 2000),
        additionalNotes: clampString(r.additionalNotes, 2000),
        relatedTaskIds: Array.isArray(r.relatedTaskIds) ? r.relatedTaskIds.slice(0, 30) : [],
        afterNoonSlot: Boolean(r.afterNoonSlot),
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      })
    );
  }

  // 6. Work Schedules
  const activeScheduleIds = new Set<string>();
  for (const s of snapshot.workSchedules.slice(0, 200)) {
    if (!isSafeDocId(s.id) || !isSafeDocId(s.userId)) continue;
    activeScheduleIds.add(s.id);
    const schedPayload: Record<string, unknown> = {
      id: s.id,
      userId: s.userId,
      userName: clampString(s.userName, 120),
      userDesignation: clampString(s.userDesignation, 100),
      userDepartment: clampString(s.userDepartment, 100),
      taskTitle: clampString(s.taskTitle, 200),
      clientOrProject: clampString(s.clientOrProject, 160),
      date: clampString(s.date, 20),
      startTime: clampString(s.startTime, 16),
      endTime: clampString(s.endTime, 16),
      durationMinutes: Math.max(0, Math.min(1440, Number(s.durationMinutes) || 0)),
      priority: s.priority,
      status: s.status,
      progressPercent: Math.max(0, Math.min(100, Number(s.progressPercent) || 0)),
      notes: clampString(s.notes, 1500),
      aiGenerated: Boolean(s.aiGenerated),
      createdAt: clampString(s.createdAt, 64),
      updatedAtIso: clampString(s.updatedAt, 64, s.createdAt),
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    };
    if (s.taskId) schedPayload.taskId = clampString(s.taskId, 128);
    if (s.weekStart) schedPayload.weekStart = clampString(s.weekStart, 20);
    if (s.weekEnd) schedPayload.weekEnd = clampString(s.weekEnd, 20);
    if (s.dayOfWeek) schedPayload.dayOfWeek = clampString(s.dayOfWeek, 24);
    if (s.aiRationale) schedPayload.aiRationale = clampString(s.aiRationale, 1000);
    if (s.completedAt) schedPayload.completedAt = clampString(s.completedAt, 64);

    pendingOps.push((batch) => batch.set(doc(db, 'crmWorkSchedules', s.id), schedPayload));
  }

  try {
    const existingSched = await getDocs(buildCollectionQuery('crmWorkSchedules', user));
    for (const snap of existingSched.docs) {
      if (!activeScheduleIds.has(snap.id)) {
        pendingOps.push((batch) => batch.delete(doc(db, 'crmWorkSchedules', snap.id)));
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'crmWorkSchedules');
  }

  // Commit in chunks of 180 operations (well within Firestore's 500-op batch limit)
  const CHUNK_SIZE = 180;
  for (let i = 0; i < pendingOps.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of pendingOps.slice(i, i + CHUNK_SIZE)) {
      op(batch);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'workspace_batch_sync');
    }
  }

  return true;
}
