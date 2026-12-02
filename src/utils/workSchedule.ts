import { TaskItem, UserAccount, WorkScheduleBlock, WorkScheduleStatus } from '../types.js';

export interface RawAiScheduleBlock {
  userId?: unknown;
  taskId?: unknown;
  taskTitle?: unknown;
  clientOrProject?: unknown;
  date?: unknown;
  dayOfWeek?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  priority?: unknown;
  notes?: unknown;
  aiRationale?: unknown;
}

export interface WeekDayInfo {
  date: string; // YYYY-MM-DD
  dayName: string; // Monday .. Saturday
  shortDay: string; // Mon .. Sat
  dayLabel: string; // e.g. Mon, 30 Nov
}

export interface EmployeeScheduleSummary {
  userId: string;
  userName: string;
  userDesignation: string;
  userDepartment: string;
  totalBlocks: number;
  completedBlocks: number;
  inProgressBlocks: number;
  scheduledBlocks: number;
  blockedBlocks: number;
  scheduledDaysCount: number;
  totalMinutes: number;
  completedMinutes: number;
  progressPercent: number;
  blocks: WorkScheduleBlock[];
}

export interface TeamScheduleProgressSummary {
  totalBlocks: number;
  completedBlocks: number;
  inProgressBlocks: number;
  scheduledBlocks: number;
  blockedBlocks: number;
  scheduledDaysCount: number;
  totalMinutes: number;
  completedMinutes: number;
  overallProgressPercent: number;
  employees: EmployeeScheduleSummary[];
}

const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return hours * 60 + minutes;
}

export function formatMinutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12h(hhmm: string): string {
  const mins = parseTimeToMinutes(hhmm);
  if (mins === null) return hhmm;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatDurationLabel(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function shiftIsoDate(dateStr: string, deltaDays: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? new Date(`${dateStr}T12:00:00Z`)
    : new Date();
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

/**
 * Returns the Monday ISO date (YYYY-MM-DD) for the workweek containing `dateStr`.
 */
export function getWeekStartIso(dateStr?: string): string {
  const base =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
      ? new Date(`${dateStr}T12:00:00Z`)
      : new Date();
  const utcDay = base.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const diffToMonday = utcDay === 0 ? -6 : 1 - utcDay;
  base.setUTCDate(base.getUTCDate() + diffToMonday);
  return base.toISOString().slice(0, 10);
}

/**
 * Returns the Saturday ISO date (YYYY-MM-DD) ending the 6-day workweek starting on `weekStartIso`.
 */
export function getWeekEndIso(weekStartIso: string): string {
  return shiftIsoDate(getWeekStartIso(weekStartIso), 5);
}

/**
 * Shifts a weekStart Monday ISO date by `deltaWeeks` full weeks.
 */
export function shiftIsoWeek(weekStartIso: string, deltaWeeks: number): string {
  return shiftIsoDate(getWeekStartIso(weekStartIso), deltaWeeks * 7);
}

/**
 * Returns the 6 working days (Monday through Saturday) for the given week.
 */
export function getWeekDays(weekStartIso: string): WeekDayInfo[] {
  const monday = getWeekStartIso(weekStartIso);
  return WEEKDAY_NAMES.map((dayName, idx) => {
    const date = shiftIsoDate(monday, idx);
    const parsed = new Date(`${date}T12:00:00Z`);
    const datePart = parsed.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
    return {
      date,
      dayName,
      shortDay: WEEKDAY_SHORT[idx],
      dayLabel: `${WEEKDAY_SHORT[idx]}, ${datePart}`,
    };
  });
}

/**
 * Formats a readable workweek range such as "30 Nov – 5 Dec 2026".
 */
export function formatWeekRangeLabel(weekStartIso: string): string {
  const monday = getWeekStartIso(weekStartIso);
  const saturday = getWeekEndIso(monday);
  const start = new Date(`${monday}T12:00:00Z`);
  const end = new Date(`${saturday}T12:00:00Z`);
  const startLabel = start.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const endLabel = end.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `${startLabel} – ${endLabel}`;
}

export function getDayNameForIsoDate(dateStr: string): string {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return 'Monday';
  return parsed.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

export function isDateInWorkWeek(dateStr: string, weekStartIso: string): boolean {
  const monday = getWeekStartIso(weekStartIso);
  const sunday = shiftIsoDate(monday, 6);
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr) && dateStr >= monday && dateStr <= sunday;
}

function resolveDayDateInWeek(
  rawDate: unknown,
  rawDayOfWeek: unknown,
  weekDays: WeekDayInfo[],
  fallbackIdx: number
): WeekDayInfo {
  const dateStr = String(rawDate ?? '').trim().slice(0, 10);
  const exactByDate = weekDays.find((d) => d.date === dateStr);
  if (exactByDate) return exactByDate;

  const dayText = String(rawDayOfWeek ?? '').trim().toLowerCase();
  if (dayText) {
    const exactByDay = weekDays.find(
      (d) =>
        d.dayName.toLowerCase() === dayText ||
        d.shortDay.toLowerCase() === dayText ||
        dayText.startsWith(d.shortDay.toLowerCase())
    );
    if (exactByDay) return exactByDay;
  }

  return weekDays[fallbackIdx % weekDays.length];
}

/**
 * Normalizes AI-generated weekly work schedule items across Monday–Saturday (day-based, never hour-based).
 * Preserves already completed blocks for that week and prevents duplicate (employee, day, deliverable) entries.
 */
export function normalizeWeeklyScheduleBlocks(params: {
  rawBlocks: RawAiScheduleBlock[];
  employees: UserAccount[];
  tasks: TaskItem[];
  weekStart: string;
  preservedBlocks?: WorkScheduleBlock[];
  nowIso?: string;
}): WorkScheduleBlock[] {
  const {
    rawBlocks,
    employees,
    tasks,
    weekStart,
    preservedBlocks = [],
    nowIso = new Date().toISOString(),
  } = params;

  const normalizedWeekStart = getWeekStartIso(weekStart);
  const normalizedWeekEnd = getWeekEndIso(normalizedWeekStart);
  const weekDays = getWeekDays(normalizedWeekStart);

  const employeeById = new Map(employees.map((e) => [e.id, e]));
  const employeeByName = new Map(employees.map((e) => [e.name.trim().toLowerCase(), e]));
  const taskById = new Map(tasks.map((t) => [t.id, t]));

  const seenKeys = new Set<string>();
  const dayCountByUser = new Map<string, number>();

  for (const existing of preservedBlocks) {
    if (!isDateInWorkWeek(existing.date, normalizedWeekStart)) continue;
    seenKeys.add(`${existing.userId}|${existing.date}|${existing.taskTitle.trim().toLowerCase()}`);
    dayCountByUser.set(existing.userId, (dayCountByUser.get(existing.userId) || 0) + 1);
  }

  const normalized: WorkScheduleBlock[] = [];
  const stamp = Date.now().toString().slice(-6);

  for (let i = 0; i < rawBlocks.length; i++) {
    const item = rawBlocks[i];
    if (!item || typeof item !== 'object') continue;

    const rawUserRef = String(item.userId ?? '').trim();
    const employee =
      employeeById.get(rawUserRef) || employeeByName.get(rawUserRef.toLowerCase()) || null;
    if (!employee) continue;

    const rawTaskId = String(item.taskId ?? '').trim();
    const linkedTask = rawTaskId ? taskById.get(rawTaskId) : undefined;

    const rawTitle = String(item.taskTitle ?? '').trim().slice(0, 140);
    const taskTitle = rawTitle || linkedTask?.title || '';
    if (!taskTitle) continue;

    const userCount = dayCountByUser.get(employee.id) || 0;
    const chosenDay = resolveDayDateInWeek(item.date, item.dayOfWeek, weekDays, userCount);

    const dedupeKey = `${employee.id}|${chosenDay.date}|${taskTitle.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    dayCountByUser.set(employee.id, userCount + 1);

    const priorityRaw = String(item.priority ?? '').toLowerCase();
    const priority: 'high' | 'medium' | 'low' =
      priorityRaw === 'high' || priorityRaw === 'medium' || priorityRaw === 'low'
        ? priorityRaw
        : linkedTask?.priority || 'medium';

    const clientOrProject =
      String(item.clientOrProject ?? '').trim().slice(0, 100) ||
      linkedTask?.clientOrProject ||
      'Prosmack Operations';

    const notes =
      String(item.notes ?? '').trim().slice(0, 500) ||
      'Scheduled weekly deliverable milestone.';

    const aiRationale = String(item.aiRationale ?? '').trim().slice(0, 240);

    normalized.push({
      id: `sch-${stamp}-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      userId: employee.id,
      userName: employee.name,
      userDesignation: employee.designation,
      userDepartment: employee.department,
      taskId: linkedTask ? linkedTask.id : undefined,
      taskTitle,
      clientOrProject,
      date: chosenDay.date,
      weekStart: normalizedWeekStart,
      weekEnd: normalizedWeekEnd,
      dayOfWeek: chosenDay.dayName,
      startTime: '',
      endTime: '',
      durationMinutes: 0,
      priority,
      status: 'scheduled',
      progressPercent: 0,
      notes,
      aiGenerated: true,
      aiRationale: aiRationale || undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  return normalized.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.userName.localeCompare(b.userName);
  });
}

export function resolveScheduleProgressPatch(
  current: WorkScheduleBlock,
  patch: {
    status?: WorkScheduleStatus;
    progressPercent?: number;
    notes?: string;
  },
  nowIso = new Date().toISOString()
): WorkScheduleBlock {
  let nextStatus: WorkScheduleStatus = current.status;
  let nextPct = current.progressPercent;

  if (typeof patch.progressPercent === 'number' && !Number.isNaN(patch.progressPercent)) {
    nextPct = Math.max(0, Math.min(100, Math.round(patch.progressPercent)));
  }

  if (
    patch.status === 'scheduled' ||
    patch.status === 'in_progress' ||
    patch.status === 'completed' ||
    patch.status === 'blocked'
  ) {
    nextStatus = patch.status;
    if (patch.status === 'completed') {
      nextPct = 100;
    } else if (patch.status === 'scheduled' && typeof patch.progressPercent !== 'number') {
      nextPct = 0;
    } else if (patch.status === 'in_progress' && typeof patch.progressPercent !== 'number' && nextPct === 0) {
      nextPct = 50;
    }
  } else if (typeof patch.progressPercent === 'number') {
    if (nextPct >= 100) nextStatus = 'completed';
    else if (nextPct > 0 && nextStatus === 'scheduled') nextStatus = 'in_progress';
    else if (nextPct === 0 && nextStatus === 'completed') nextStatus = 'scheduled';
  }

  const nextNotes =
    typeof patch.notes === 'string' ? patch.notes.trim().slice(0, 500) : current.notes;

  return {
    ...current,
    status: nextStatus,
    progressPercent: nextPct,
    notes: nextNotes,
    updatedAt: nowIso,
    completedAt: nextStatus === 'completed' ? current.completedAt || nowIso : undefined,
  };
}

function sortBlocksChronologically(blocks: WorkScheduleBlock[]): WorkScheduleBlock[] {
  return [...blocks].sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    if (a.priority !== b.priority) {
      const rank = { high: 0, medium: 1, low: 2 };
      return rank[a.priority] - rank[b.priority];
    }
    return a.taskTitle.localeCompare(b.taskTitle);
  });
}

export function summarizeScheduleProgress(
  blocks: WorkScheduleBlock[],
  employees: UserAccount[]
): TeamScheduleProgressSummary {
  const blocksByUser = new Map<string, WorkScheduleBlock[]>();
  for (const b of blocks) {
    const list = blocksByUser.get(b.userId) || [];
    list.push(b);
    blocksByUser.set(b.userId, list);
  }

  const employeeIds = new Set(employees.map((e) => e.id));
  const employeeSummaries: EmployeeScheduleSummary[] = employees.map((emp) => {
    const empBlocks = sortBlocksChronologically(blocksByUser.get(emp.id) || []);
    return buildEmployeeSummary(emp.id, emp.name, emp.designation, emp.department, empBlocks);
  });

  for (const [uid, empBlocks] of blocksByUser.entries()) {
    if (employeeIds.has(uid)) continue;
    const sample = empBlocks[0];
    employeeSummaries.push(
      buildEmployeeSummary(
        uid,
        sample.userName,
        sample.userDesignation,
        sample.userDepartment,
        sortBlocksChronologically(empBlocks)
      )
    );
  }

  const totalBlocks = blocks.length;
  const completedBlocks = blocks.filter((b) => b.status === 'completed').length;
  const inProgressBlocks = blocks.filter((b) => b.status === 'in_progress').length;
  const scheduledBlocks = blocks.filter((b) => b.status === 'scheduled').length;
  const blockedBlocks = blocks.filter((b) => b.status === 'blocked').length;
  const scheduledDaysCount = new Set(blocks.map((b) => b.date)).size;

  const totalMinutes = blocks.reduce((acc, b) => acc + Math.max(0, b.durationMinutes), 0);
  const completedMinutes = blocks.reduce(
    (acc, b) => acc + Math.round((Math.max(0, b.durationMinutes) * b.progressPercent) / 100),
    0
  );

  const overallProgressPercent =
    totalBlocks > 0
      ? Math.round(blocks.reduce((acc, b) => acc + b.progressPercent, 0) / totalBlocks)
      : 0;

  return {
    totalBlocks,
    completedBlocks,
    inProgressBlocks,
    scheduledBlocks,
    blockedBlocks,
    scheduledDaysCount,
    totalMinutes,
    completedMinutes,
    overallProgressPercent,
    employees: employeeSummaries,
  };
}

function buildEmployeeSummary(
  userId: string,
  userName: string,
  userDesignation: string,
  userDepartment: string,
  empBlocks: WorkScheduleBlock[]
): EmployeeScheduleSummary {
  const totalBlocks = empBlocks.length;
  const completedBlocks = empBlocks.filter((b) => b.status === 'completed').length;
  const inProgressBlocks = empBlocks.filter((b) => b.status === 'in_progress').length;
  const scheduledBlocks = empBlocks.filter((b) => b.status === 'scheduled').length;
  const blockedBlocks = empBlocks.filter((b) => b.status === 'blocked').length;
  const scheduledDaysCount = new Set(empBlocks.map((b) => b.date)).size;
  const totalMinutes = empBlocks.reduce((acc, b) => acc + Math.max(0, b.durationMinutes), 0);
  const completedMinutes = empBlocks.reduce(
    (acc, b) => acc + Math.round((Math.max(0, b.durationMinutes) * b.progressPercent) / 100),
    0
  );
  const progressPercent =
    totalBlocks > 0
      ? Math.round(empBlocks.reduce((acc, b) => acc + b.progressPercent, 0) / totalBlocks)
      : 0;

  return {
    userId,
    userName,
    userDesignation,
    userDepartment,
    totalBlocks,
    completedBlocks,
    inProgressBlocks,
    scheduledBlocks,
    blockedBlocks,
    scheduledDaysCount,
    totalMinutes,
    completedMinutes,
    progressPercent,
    blocks: empBlocks,
  };
}
