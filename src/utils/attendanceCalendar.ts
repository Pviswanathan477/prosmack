import { AttendanceLog, UserAccount, UserRole } from '../types.js';

export type DayAttendanceStatus =
  | 'present'
  | 'half_day'
  | 'active'
  | 'absent'
  | 'weekend'
  | 'future';

export interface AttendanceCalendarDay {
  date: string; // YYYY-MM-DD
  dayOfMonth: number;
  inCurrentMonth: boolean;
  isToday: boolean;
  isWeekend: boolean;
  isFuture: boolean;
  status: DayAttendanceStatus;
  logs: AttendanceLog[];
  totalMinutes: number;
  totalHours: number;
  presentEmployeeCount: number;
  totalEmployeeCount: number;
  officeCount: number;
  remoteCount: number;
  fieldCount: number;
}

export interface EmployeeMonthlyAttendanceRow {
  userId: string;
  userName: string;
  department: string;
  presentDays: number;
  halfDays: number;
  activeDays: number;
  absentDays: number;
  officeDays: number;
  remoteDays: number;
  fieldDays: number;
  totalHours: number;
  avgHoursPerPresentDay: number;
  attendanceRatePercent: number;
}

export interface MonthlyAttendanceCalendarReport {
  year: number;
  month: number; // 1-12
  monthKey: string; // YYYY-MM
  monthLabel: string;
  selectedEmployeeId: string | 'all';
  workingDaysElapsed: number;
  totalWorkingDaysInMonth: number;
  presentDays: number;
  halfDays: number;
  activeDays: number;
  absentDays: number;
  totalHours: number;
  avgHoursPerShift: number;
  attendanceRatePercent: number;
  officeShifts: number;
  remoteShifts: number;
  fieldShifts: number;
  cells: AttendanceCalendarDay[];
  employeeSummary: EmployeeMonthlyAttendanceRow[];
}

export function formatDateKey(year: number, month: number, day: number): string {
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${year}-${m}-${d}`;
}

export function parseMonthKey(monthKey: string): { year: number; month: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.trim());
  if (!match) {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }
  const year = Number(match[1]);
  const month = Math.max(1, Math.min(12, Number(match[2])));
  return { year, month };
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const { year, month } = parseMonthKey(monthKey);
  const d = new Date(year, month - 1 + deltaMonths, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function getEffectiveMinutes(log: AttendanceLog, referenceNowMs: number): number {
  if (log.status === 'completed' || log.durationMinutes > 0) {
    return Math.max(0, log.durationMinutes);
  }
  const start = Date.parse(log.loginTime);
  if (Number.isNaN(start)) return 0;
  return Math.max(0, Math.round((referenceNowMs - start) / 60000));
}

export function buildMonthlyAttendanceCalendar(params: {
  year: number;
  month: number; // 1-12
  attendanceLogs: AttendanceLog[];
  users: UserAccount[];
  selectedEmployeeId?: string | 'all';
  referenceDate?: Date;
}): MonthlyAttendanceCalendarReport {
  const {
    year,
    month,
    attendanceLogs,
    users,
    selectedEmployeeId = 'all',
    referenceDate = new Date(),
  } = params;

  const todayKey = formatDateKey(
    referenceDate.getFullYear(),
    referenceDate.getMonth() + 1,
    referenceDate.getDate()
  );
  const referenceNowMs = referenceDate.getTime();
  const monthKey = `${year}-${String(month).padStart(2, '0')}`;
  const monthLabel = new Date(year, month - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });

  const allEmployees = users.filter((u) => u.role === UserRole.EMPLOYEE);
  const trackedEmployees =
    selectedEmployeeId === 'all'
      ? allEmployees.length > 0
        ? allEmployees
        : users
      : users.filter((u) => u.id === selectedEmployeeId);

  const trackedIds = new Set(trackedEmployees.map((u) => u.id));
  const filteredLogs = attendanceLogs.filter((log) => {
    if (!log.date.startsWith(monthKey)) return false;
    if (selectedEmployeeId !== 'all') return log.userId === selectedEmployeeId;
    return trackedIds.size === 0 || trackedIds.has(log.userId);
  });

  const logsByDate = new Map<string, AttendanceLog[]>();
  for (const log of filteredLogs) {
    const existing = logsByDate.get(log.date) || [];
    existing.push(log);
    logsByDate.set(log.date, existing);
  }

  const firstOfMonth = new Date(year, month - 1, 1);
  const startWeekday = firstOfMonth.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, month, 0).getDate();
  const prevMonthDays = new Date(year, month - 1, 0).getDate();

  const cells: AttendanceCalendarDay[] = [];

  // Leading pad cells from previous month
  for (let i = startWeekday - 1; i >= 0; i--) {
    const d = prevMonthDays - i;
    const prevDate = new Date(year, month - 2, d);
    const dk = formatDateKey(prevDate.getFullYear(), prevDate.getMonth() + 1, prevDate.getDate());
    const dow = prevDate.getDay();
    cells.push({
      date: dk,
      dayOfMonth: d,
      inCurrentMonth: false,
      isToday: dk === todayKey,
      isWeekend: dow === 0 || dow === 6,
      isFuture: dk > todayKey,
      status: dow === 0 || dow === 6 ? 'weekend' : dk > todayKey ? 'future' : 'absent',
      logs: [],
      totalMinutes: 0,
      totalHours: 0,
      presentEmployeeCount: 0,
      totalEmployeeCount: trackedEmployees.length,
      officeCount: 0,
      remoteCount: 0,
      fieldCount: 0,
    });
  }

  let workingDaysElapsed = 0;
  let totalWorkingDaysInMonth = 0;
  let presentDays = 0;
  let halfDays = 0;
  let activeDays = 0;
  let absentDays = 0;
  let totalMinutesMonth = 0;
  let officeShifts = 0;
  let remoteShifts = 0;
  let fieldShifts = 0;
  let totalShiftCount = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const dateObj = new Date(year, month - 1, day);
    const dk = formatDateKey(year, month, day);
    const dow = dateObj.getDay();
    const isWeekend = dow === 0 || dow === 6;
    const isFuture = dk > todayKey;
    const isToday = dk === todayKey;
    const dayLogs = logsByDate.get(dk) || [];

    if (!isWeekend) {
      totalWorkingDaysInMonth += 1;
      if (!isFuture) {
        workingDaysElapsed += 1;
      }
    }

    const dayMinutes = dayLogs.reduce((sum, l) => sum + getEffectiveMinutes(l, referenceNowMs), 0);
    const uniqueUsers = new Set(dayLogs.map((l) => l.userId));
    const officeCount = dayLogs.filter((l) => l.workMode === 'office').length;
    const remoteCount = dayLogs.filter((l) => l.workMode === 'remote').length;
    const fieldCount = dayLogs.filter((l) => l.workMode === 'field').length;
    const hasActive = dayLogs.some((l) => l.status === 'active');

    totalMinutesMonth += dayMinutes;
    officeShifts += officeCount;
    remoteShifts += remoteCount;
    fieldShifts += fieldCount;
    totalShiftCount += dayLogs.length;

    let status: DayAttendanceStatus;
    if (isFuture && dayLogs.length === 0) {
      status = 'future';
    } else if (dayLogs.length > 0) {
      if (hasActive && selectedEmployeeId !== 'all') {
        status = 'active';
      } else if (selectedEmployeeId !== 'all') {
        status = dayMinutes >= 300 ? 'present' : 'half_day';
      } else {
        // Team view: full present if >= half of team attended, else half_day (partial)
        const threshold = Math.max(1, Math.ceil(trackedEmployees.length * 0.6));
        status = hasActive && isToday ? 'active' : uniqueUsers.size >= threshold ? 'present' : 'half_day';
      }
    } else if (isWeekend) {
      status = 'weekend';
    } else {
      status = 'absent';
    }

    if (status === 'present') presentDays += 1;
    else if (status === 'half_day') halfDays += 1;
    else if (status === 'active') activeDays += 1;
    else if (status === 'absent' && !isWeekend && !isFuture) absentDays += 1;

    cells.push({
      date: dk,
      dayOfMonth: day,
      inCurrentMonth: true,
      isToday,
      isWeekend,
      isFuture,
      status,
      logs: dayLogs,
      totalMinutes: dayMinutes,
      totalHours: Number((dayMinutes / 60).toFixed(1)),
      presentEmployeeCount: uniqueUsers.size,
      totalEmployeeCount: trackedEmployees.length,
      officeCount,
      remoteCount,
      fieldCount,
    });
  }

  // Trailing pad cells to complete final week row
  const remainder = cells.length % 7;
  const trailingCount = remainder === 0 ? 0 : 7 - remainder;
  for (let d = 1; d <= trailingCount; d++) {
    const nextDate = new Date(year, month, d);
    const dk = formatDateKey(nextDate.getFullYear(), nextDate.getMonth() + 1, nextDate.getDate());
    const dow = nextDate.getDay();
    cells.push({
      date: dk,
      dayOfMonth: d,
      inCurrentMonth: false,
      isToday: dk === todayKey,
      isWeekend: dow === 0 || dow === 6,
      isFuture: dk > todayKey,
      status: dow === 0 || dow === 6 ? 'weekend' : 'future',
      logs: [],
      totalMinutes: 0,
      totalHours: 0,
      presentEmployeeCount: 0,
      totalEmployeeCount: trackedEmployees.length,
      officeCount: 0,
      remoteCount: 0,
      fieldCount: 0,
    });
  }

  // Per-employee monthly summary table
  const employeeSummary: EmployeeMonthlyAttendanceRow[] = trackedEmployees.map((emp) => {
    const empLogs = attendanceLogs.filter((l) => l.userId === emp.id && l.date.startsWith(monthKey));
    const byDate = new Map<string, AttendanceLog[]>();
    for (const l of empLogs) {
      const list = byDate.get(l.date) || [];
      list.push(l);
      byDate.set(l.date, list);
    }

    let empPresent = 0;
    let empHalf = 0;
    let empActive = 0;
    let empOffice = 0;
    let empRemote = 0;
    let empField = 0;
    let empMinutes = 0;

    for (const [, dLogs] of byDate.entries()) {
      const mins = dLogs.reduce((s, l) => s + getEffectiveMinutes(l, referenceNowMs), 0);
      empMinutes += mins;
      if (dLogs.some((l) => l.status === 'active')) empActive += 1;
      else if (mins >= 300) empPresent += 1;
      else empHalf += 1;

      const primaryMode = dLogs[0]?.workMode;
      if (primaryMode === 'office') empOffice += 1;
      else if (primaryMode === 'remote') empRemote += 1;
      else if (primaryMode === 'field') empField += 1;
    }

    const attendedDays = empPresent + empHalf + empActive;
    const empAbsent = Math.max(0, workingDaysElapsed - attendedDays);
    const totalHours = Number((empMinutes / 60).toFixed(1));
    const avgHoursPerPresentDay = attendedDays > 0 ? Number((totalHours / attendedDays).toFixed(1)) : 0;
    const attendanceRatePercent =
      workingDaysElapsed > 0 ? Math.min(100, Math.round((attendedDays / workingDaysElapsed) * 100)) : 100;

    return {
      userId: emp.id,
      userName: emp.name,
      department: emp.department,
      presentDays: empPresent,
      halfDays: empHalf,
      activeDays: empActive,
      absentDays: empAbsent,
      officeDays: empOffice,
      remoteDays: empRemote,
      fieldDays: empField,
      totalHours,
      avgHoursPerPresentDay,
      attendanceRatePercent,
    };
  });

  const totalHours = Number((totalMinutesMonth / 60).toFixed(1));
  const avgHoursPerShift = totalShiftCount > 0 ? Number((totalHours / totalShiftCount).toFixed(1)) : 0;

  let attendanceRatePercent = 100;
  if (workingDaysElapsed > 0 && employeeSummary.length > 0) {
    const avgRate =
      employeeSummary.reduce((sum, row) => sum + row.attendanceRatePercent, 0) / employeeSummary.length;
    attendanceRatePercent = Math.round(avgRate);
  }

  return {
    year,
    month,
    monthKey,
    monthLabel,
    selectedEmployeeId,
    workingDaysElapsed,
    totalWorkingDaysInMonth,
    presentDays,
    halfDays,
    activeDays,
    absentDays,
    totalHours,
    avgHoursPerShift,
    attendanceRatePercent,
    officeShifts,
    remoteShifts,
    fieldShifts,
    cells,
    employeeSummary,
  };
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

export function generateAttendanceCalendarCsv(report: MonthlyAttendanceCalendarReport): string {
  const lines: string[] = [];

  lines.push(
    [
      'Section',
      'Month',
      'Employee',
      'Department',
      'Present Days',
      'Half Days',
      'Active Days',
      'Absent Days',
      'Office Days',
      'Remote Days',
      'Field Days',
      'Total Hours',
      'Attendance %',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const row of report.employeeSummary) {
    lines.push(
      [
        'MONTHLY_SUMMARY',
        report.monthLabel,
        row.userName,
        row.department,
        row.presentDays,
        row.halfDays,
        row.activeDays,
        row.absentDays,
        row.officeDays,
        row.remoteDays,
        row.fieldDays,
        row.totalHours.toFixed(1),
        `${row.attendanceRatePercent}%`,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push(
    ['Section', 'Date', 'Day Status', 'Employee', 'Work Mode', 'Login Time', 'Logoff Time', 'Duration (hrs)', 'Shift Status']
      .map(escapeCsvCell)
      .join(',')
  );

  for (const cell of report.cells) {
    if (!cell.inCurrentMonth) continue;
    if (cell.logs.length === 0) {
      lines.push(
        ['CALENDAR_DAY', cell.date, cell.status, '-', '-', '-', '-', '0.0', cell.status]
          .map(escapeCsvCell)
          .join(',')
      );
    } else {
      for (const log of cell.logs) {
        lines.push(
          [
            'CALENDAR_DAY',
            cell.date,
            cell.status,
            log.userName,
            log.workMode,
            log.loginTime,
            log.logoffTime || 'Active',
            (log.durationMinutes / 60).toFixed(1),
            log.status,
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      }
    }
  }

  return lines.join('\n');
}
