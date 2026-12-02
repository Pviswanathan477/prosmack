import { DailyProgressReport, TaskItem, TaskStatus, UserAccount, UserRole } from '../types.js';

/**
 * Maximum number of distinct active projects an individual employee may hold simultaneously.
 * Up to 3 active projects per individual employee.
 */
export const MAX_ACTIVE_PROJECTS_PER_EMPLOYEE = 3;

const ACTIVE_WORKING_STATUSES = new Set<TaskStatus>([
  TaskStatus.ASSIGNED,
  TaskStatus.IN_PROGRESS,
  TaskStatus.CORRECTION_REQUESTED,
]);

const GENERIC_PROJECT_LABELS = new Set([
  '',
  'prosmack client',
  'client',
  'general',
  'n/a',
  'none',
  '-',
]);

const LEADERSHIP_DESIGNATION_REGEX = /\b(team\s*manager|manager|team\s*lead|team\s*leader|project\s*lead|lead)\b/i;

/**
 * Normalizes a task's project identifier so tasks on the same client/project share one project slot,
 * while generic/untitled client names fall back to the task title so distinct projects are still counted.
 */
export function normalizeProjectKey(clientOrProject?: string, taskTitle?: string): string {
  const rawClient = String(clientOrProject || '').trim();
  const normalizedClient = rawClient.toLowerCase().replace(/\s+/g, ' ');
  if (normalizedClient && !GENERIC_PROJECT_LABELS.has(normalizedClient)) {
    return normalizedClient;
  }
  const normalizedTitle = String(taskTitle || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return normalizedTitle || 'general project';
}

export function getDisplayProjectName(clientOrProject?: string, taskTitle?: string): string {
  const rawClient = String(clientOrProject || '').trim();
  if (rawClient && !GENERIC_PROJECT_LABELS.has(rawClient.toLowerCase())) {
    return rawClient;
  }
  return String(taskTitle || '').trim() || 'General Project';
}

export function isActiveWorkingTask(task: Pick<TaskItem, 'status'>): boolean {
  return ACTIVE_WORKING_STATUSES.has(task.status);
}

export interface EmployeeProjectLoad {
  userId: string;
  activeTaskCount: number;
  activeProjectKeys: string[];
  activeProjectNames: string[];
  activeProjectCount: number;
  remainingProjectSlots: number;
  isAtLimit: boolean;
  isIdle: boolean;
}

/**
 * Computes an employee's current active project load based on tasks in ASSIGNED, IN_PROGRESS, or CORRECTION_REQUESTED.
 */
export function getEmployeeProjectLoad(userId: string, tasks: TaskItem[]): EmployeeProjectLoad {
  const workingTasks = tasks.filter((t) => t.assignedToId === userId && isActiveWorkingTask(t));
  const keyToName = new Map<string, string>();
  for (const t of workingTasks) {
    const key = normalizeProjectKey(t.clientOrProject, t.title);
    if (!keyToName.has(key)) {
      keyToName.set(key, getDisplayProjectName(t.clientOrProject, t.title));
    }
  }
  const activeProjectKeys = Array.from(keyToName.keys());
  const activeProjectNames = Array.from(keyToName.values());
  const activeProjectCount = activeProjectKeys.length;
  const remainingProjectSlots = Math.max(0, MAX_ACTIVE_PROJECTS_PER_EMPLOYEE - activeProjectCount);

  return {
    userId,
    activeTaskCount: workingTasks.length,
    activeProjectKeys,
    activeProjectNames,
    activeProjectCount,
    remainingProjectSlots,
    isAtLimit: activeProjectCount >= MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
    isIdle: workingTasks.length === 0,
  };
}

export interface ProjectAssignmentCheck {
  allowed: boolean;
  activeProjectCount: number;
  maxAllowed: number;
  activeProjectNames: string[];
  reason?: string;
}

/**
 * Checks whether an employee can be assigned a task for the given project without exceeding 3 active projects.
 * Adding another deliverable to a project the employee is already working on is permitted;
 * assigning a 4th distinct active project is strictly blocked.
 */
export function canAssignProjectToEmployee(params: {
  userId: string;
  userName: string;
  clientOrProject?: string;
  taskTitle?: string;
  tasks: TaskItem[];
  pendingProjectKeysForUser?: string[];
}): ProjectAssignmentCheck {
  const { userId, userName, clientOrProject, taskTitle, tasks, pendingProjectKeysForUser = [] } = params;
  const load = getEmployeeProjectLoad(userId, tasks);

  const combinedKeys = new Set(load.activeProjectKeys);
  const combinedNames = [...load.activeProjectNames];
  for (const key of pendingProjectKeysForUser) {
    if (!combinedKeys.has(key)) {
      combinedKeys.add(key);
      combinedNames.push(key);
    }
  }

  const incomingKey = normalizeProjectKey(clientOrProject, taskTitle);
  const alreadyOnSameProject = combinedKeys.has(incomingKey);
  const currentCount = combinedKeys.size;

  if (!alreadyOnSameProject && currentCount >= MAX_ACTIVE_PROJECTS_PER_EMPLOYEE) {
    return {
      allowed: false,
      activeProjectCount: currentCount,
      maxAllowed: MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
      activeProjectNames: combinedNames,
      reason: `${userName} already has ${currentCount} active projects (${combinedNames.join(', ')}). Each employee can hold at most ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects.`,
    };
  }

  return {
    allowed: true,
    activeProjectCount: currentCount,
    maxAllowed: MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
    activeProjectNames: combinedNames,
  };
}

/**
 * Returns true if the user is an Admin, Developer, Team Manager, or Team Lead
 * who should receive idle-employee availability alerts.
 */
export function isLeadershipAlertRecipient(
  user: Pick<UserAccount, 'role' | 'designation' | 'active'>
): boolean {
  if (user.active === false) return false;
  if (user.role === UserRole.DEVELOPER || user.role === UserRole.ADMIN) return true;
  return LEADERSHIP_DESIGNATION_REGEX.test(String(user.designation || ''));
}

/**
 * Returns all active leadership recipients (Admin, Developer, Team Manager, Team Lead),
 * excluding an optional userId (e.g., the employee themselves).
 */
export function getLeadershipAlertRecipients(
  users: UserAccount[],
  excludeUserId?: string
): UserAccount[] {
  return users.filter(
    (u) => u.id !== excludeUserId && isLeadershipAlertRecipient(u)
  );
}

/**
 * Returns all active employees who currently have 0 active working projects.
 */
export function getIdleEmployees(users: UserAccount[], tasks: TaskItem[]): UserAccount[] {
  return users.filter((u) => {
    if (u.role !== UserRole.EMPLOYEE || u.active === false) return false;
    return getEmployeeProjectLoad(u.id, tasks).isIdle;
  });
}

/**
 * Computes the local calendar date (YYYY-MM-DD) and local hour (0–23) for an optional browser tzOffsetMinutes.
 * Note: JS Date.prototype.getTimezoneOffset() returns UTC_minutes - local_minutes (e.g., IST UTC+5:30 => -330).
 */
export function getLocalClockParts(
  now: Date = new Date(),
  tzOffsetMinutes?: number
): { dateIso: string; hour: number; minute: number } {
  if (typeof tzOffsetMinutes === 'number' && Number.isFinite(tzOffsetMinutes)) {
    const wallMs = now.getTime() - tzOffsetMinutes * 60 * 1000;
    const wall = new Date(wallMs);
    const y = wall.getUTCFullYear();
    const m = String(wall.getUTCMonth() + 1).padStart(2, '0');
    const d = String(wall.getUTCDate()).padStart(2, '0');
    return {
      dateIso: `${y}-${m}-${d}`,
      hour: wall.getUTCHours(),
      minute: wall.getUTCMinutes(),
    };
  }
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return {
    dateIso: `${y}-${m}-${d}`,
    hour: now.getHours(),
    minute: now.getMinutes(),
  };
}

/**
 * Determines whether the daily 12:00 PM project progress report alert should fire for an employee.
 */
export function evaluateEmployeeNoonAlert(params: {
  userId: string;
  dailyReports: Pick<DailyProgressReport, 'userId' | 'date'>[];
  existingAlertRelatedIds?: string[];
  now?: Date;
  tzOffsetMinutes?: number;
}): {
  shouldAlert: boolean;
  isDueNow: boolean;
  hasSubmittedToday: boolean;
  todayIso: string;
  dedupeKey: string;
} {
  const { userId, dailyReports, existingAlertRelatedIds = [], now = new Date(), tzOffsetMinutes } = params;
  const { dateIso, hour } = getLocalClockParts(now, tzOffsetMinutes);
  const hasSubmittedToday = dailyReports.some((r) => r.userId === userId && r.date === dateIso);
  const dedupeKey = `noon-reminder:${userId}:${dateIso}`;
  const alreadyAlerted = existingAlertRelatedIds.includes(dedupeKey);
  const isDueNow = hour >= 12 && !hasSubmittedToday;

  return {
    shouldAlert: isDueNow && !alreadyAlerted,
    isDueNow,
    hasSubmittedToday,
    todayIso: dateIso,
    dedupeKey,
  };
}
