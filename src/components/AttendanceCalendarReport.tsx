import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiRequest, downloadAttendanceCalendarCsv } from '../lib/api';
import { AttendanceLog, UserAccount, UserRole } from '../types';
import {
  AttendanceCalendarDay,
  buildMonthlyAttendanceCalendar,
  DayAttendanceStatus,
  parseMonthKey,
  shiftMonthKey,
} from '../utils/attendanceCalendar';

interface AttendanceAiInsights {
  executiveSummary: string;
  punctualityHighlights: string[];
  attentionAreas: string[];
  recommendations: string[];
  generatedAt: string;
}

interface AttendanceCalendarReportProps {
  currentUser: UserAccount;
  users: UserAccount[];
  attendanceLogs: AttendanceLog[];
  canExport?: boolean;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

const WEEKDAY_HEADERS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const STATUS_META: Record<
  DayAttendanceStatus,
  { label: string; dotClass: string; cellClass: string; textClass: string }
> = {
  present: {
    label: 'Present',
    dotClass: 'bg-emerald-600',
    cellClass: 'bg-emerald-50/45 border-emerald-200/80 hover:border-emerald-400',
    textClass: 'text-emerald-800',
  },
  active: {
    label: 'Logged In',
    dotClass: 'bg-[#E10613]',
    cellClass: 'bg-[#FEF2F2]/70 border-[#E10613]/40 hover:border-[#E10613]',
    textClass: 'text-[#E10613]',
  },
  half_day: {
    label: 'Partial / Half',
    dotClass: 'bg-amber-500',
    cellClass: 'bg-amber-50/55 border-amber-200/80 hover:border-amber-400',
    textClass: 'text-amber-800',
  },
  absent: {
    label: 'Absent',
    dotClass: 'bg-rose-400',
    cellClass: 'bg-rose-50/35 border-rose-200/70 hover:border-rose-300',
    textClass: 'text-rose-700',
  },
  weekend: {
    label: 'Weekend',
    dotClass: 'bg-neutral-300',
    cellClass: 'bg-neutral-50/60 border-neutral-200/60 hover:border-neutral-300',
    textClass: 'text-neutral-400',
  },
  future: {
    label: 'Upcoming',
    dotClass: 'bg-neutral-200',
    cellClass: 'bg-white border-neutral-100 hover:border-neutral-200',
    textClass: 'text-neutral-400',
  },
};

export const AttendanceCalendarReport: React.FC<AttendanceCalendarReportProps> = ({
  currentUser,
  users,
  attendanceLogs,
  canExport = true,
  onToast,
}) => {
  const isEmployee = currentUser.role === UserRole.EMPLOYEE;
  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const todayKey = now.toISOString().slice(0, 10);

  const [monthKey, setMonthKey] = useState<string>(currentMonthKey);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    isEmployee ? currentUser.id : 'all'
  );
  const [selectedDate, setSelectedDate] = useState<string>(todayKey);
  const [exportBusy, setExportBusy] = useState(false);

  // Gemini AI attendance insights state
  const [aiInsights, setAiInsights] = useState<AttendanceAiInsights | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const employees = useMemo(
    () => users.filter((u) => u.role === UserRole.EMPLOYEE),
    [users]
  );

  const scopedUsers = useMemo(
    () => (isEmployee ? [currentUser] : users),
    [isEmployee, currentUser, users]
  );

  const report = useMemo(() => {
    const { year, month } = parseMonthKey(monthKey);
    return buildMonthlyAttendanceCalendar({
      year,
      month,
      attendanceLogs,
      users: scopedUsers,
      selectedEmployeeId: isEmployee ? currentUser.id : selectedEmployeeId,
    });
  }, [monthKey, attendanceLogs, scopedUsers, isEmployee, currentUser.id, selectedEmployeeId]);

  const activeDayCell: AttendanceCalendarDay | undefined = useMemo(() => {
    const exact = report.cells.find((c) => c.date === selectedDate && c.inCurrentMonth);
    if (exact) return exact;
    const todayCell = report.cells.find((c) => c.isToday && c.inCurrentMonth);
    if (todayCell) return todayCell;
    const latestWithLogs = [...report.cells].reverse().find((c) => c.inCurrentMonth && c.logs.length > 0);
    return latestWithLogs || report.cells.find((c) => c.inCurrentMonth);
  }, [report.cells, selectedDate]);

  const handleShiftMonth = (delta: number) => {
    const nextKey = shiftMonthKey(monthKey, delta);
    setMonthKey(nextKey);
    setAiInsights(null);
    setAiError(null);
  };

  const handleExportCsv = async () => {
    setExportBusy(true);
    try {
      await downloadAttendanceCalendarCsv(monthKey, isEmployee ? currentUser.id : selectedEmployeeId);
      onToast(`Exported ${report.monthLabel} attendance calendar CSV.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to export attendance CSV.', 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const handleAnalyzeWithGemini = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const res = await apiRequest<{ insights: AttendanceAiInsights }>('/api/ai/attendance-insights', {
        method: 'POST',
        body: JSON.stringify({
          month: monthKey,
          userId: isEmployee ? currentUser.id : selectedEmployeeId,
        }),
      });
      setAiInsights(res.insights);
      onToast('Prosmack AI attendance analysis generated.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Prosmack AI analysis failed.';
      setAiError(msg);
      onToast(msg, 'error');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Controls Header */}
      <section className="rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-[#E10613]" />
              <h2 className="font-display text-lg font-bold text-neutral-950">
                Calendar-Wise Attendance Report
              </h2>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {isEmployee
                ? 'Inspect your daily login/logoff shifts, monthly attendance rate, and logged work hours.'
                : 'Track team and individual daily attendance across the month, inspect shift logs by date, and export reports.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Month Navigator */}
            <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-neutral-50 p-1">
              <button
                type="button"
                onClick={() => handleShiftMonth(-1)}
                aria-label="Previous month"
                className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-700 hover:bg-white hover:text-neutral-950 transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-[132px] px-2 text-center text-xs font-bold text-neutral-950">
                {report.monthLabel}
              </span>
              <button
                type="button"
                onClick={() => handleShiftMonth(1)}
                aria-label="Next month"
                className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-700 hover:bg-white hover:text-neutral-950 transition-colors cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {monthKey !== currentMonthKey && (
              <button
                type="button"
                onClick={() => {
                  setMonthKey(currentMonthKey);
                  setSelectedDate(todayKey);
                  setAiInsights(null);
                  setAiError(null);
                }}
                className="min-h-[38px] rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-700 hover:border-neutral-900 cursor-pointer"
              >
                Today
              </button>
            )}

            {!isEmployee && (
              <select
                aria-label="Filter calendar by employee"
                value={selectedEmployeeId}
                onChange={(e) => {
                  setSelectedEmployeeId(e.target.value);
                  setAiInsights(null);
                  setAiError(null);
                }}
                className="min-h-[38px] rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-800 focus:border-[#E10613] focus:outline-none"
              >
                <option value="all">All Employees ({employees.length})</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.department})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              disabled={aiLoading}
              onClick={handleAnalyzeWithGemini}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#E10613] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{aiLoading ? 'Analyzing...' : 'Analyze with Prosmack AI'}</span>
            </button>

            {canExport && (
              <button
                type="button"
                disabled={exportBusy}
                onClick={handleExportCsv}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-800 hover:border-neutral-900 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{exportBusy ? 'Exporting...' : 'Export Calendar CSV'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Monthly Attendance KPI Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 border-t border-neutral-100 pt-5 tabular-nums">
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Attendance Rate</p>
            <p className="mt-1 font-display text-xl font-bold text-[#E10613]">
              {report.attendanceRatePercent}%
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Total Hours Logged</p>
            <p className="mt-1 font-display text-xl font-bold text-neutral-950">
              {report.totalHours}h
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Present Days</p>
            <p className="mt-1 font-display text-xl font-bold text-emerald-700">
              {report.presentDays + report.activeDays}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Partial / Half Days</p>
            <p className="mt-1 font-display text-xl font-bold text-amber-700">
              {report.halfDays}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Absent Weekdays</p>
            <p className="mt-1 font-display text-xl font-bold text-rose-700">
              {report.absentDays}
            </p>
          </div>
          <div className="rounded-xl border border-neutral-200 bg-neutral-50/50 p-3">
            <p className="text-[11px] text-neutral-500">Office / Remote / Field</p>
            <p className="mt-1 font-mono text-sm font-bold text-neutral-900">
              {report.officeShifts} / {report.remoteShifts} / {report.fieldShifts}
            </p>
          </div>
        </div>
      </section>

      {/* Gemini AI Insights Card (when requested) */}
      {(aiInsights || aiError) && (
        <section
          className={`rounded-2xl border p-5 sm:p-6 ${
            aiError
              ? 'border-[#E10613]/40 bg-[#FEF2F2]/60'
              : 'border-[#E10613]/25 bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#E10613]" />
              <h3 className="font-display text-sm font-bold text-neutral-950">
                Prosmack AI Attendance Insights · {report.monthLabel}
              </h3>
            </div>
            {aiInsights && (
              <span className="font-mono text-[11px] text-neutral-400">
                Generated {new Date(aiInsights.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>

          {aiError ? (
            <p className="mt-2 text-xs font-medium text-[#B5000E]">{aiError}</p>
          ) : (
            aiInsights && (
              <div className="mt-3 space-y-4">
                <p className="text-sm leading-relaxed text-neutral-800">{aiInsights.executiveSummary}</p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs">
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3.5">
                    <p className="font-semibold text-neutral-950">Highlights</p>
                    <ul className="mt-2 space-y-1.5 text-neutral-600 list-disc pl-4">
                      {aiInsights.punctualityHighlights.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3.5">
                    <p className="font-semibold text-[#E10613]">Attention Areas</p>
                    <ul className="mt-2 space-y-1.5 text-neutral-600 list-disc pl-4">
                      {aiInsights.attentionAreas.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3.5">
                    <p className="font-semibold text-neutral-950">Recommendations</p>
                    <ul className="mt-2 space-y-1.5 text-neutral-600 list-disc pl-4">
                      {aiInsights.recommendations.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )
          )}
        </section>
      )}

      {/* Main Grid: Calendar (Left 8 cols) + Selected Day Shift Breakdown (Right 4 cols) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        <section className="lg:col-span-8 rounded-2xl border border-neutral-200 bg-white p-4 sm:p-6">
          {/* Legend */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-600">
            <span className="font-semibold text-neutral-900">
              {report.workingDaysElapsed} of {report.totalWorkingDaysInMonth} working days elapsed
            </span>
            <div className="flex flex-wrap items-center gap-3">
              {(['present', 'active', 'half_day', 'absent', 'weekend'] as DayAttendanceStatus[]).map((st) => (
                <span key={st} className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${STATUS_META[st].dotClass}`} />
                  <span>{STATUS_META[st].label}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Weekday Headers */}
          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-neutral-500 pb-2">
            {WEEKDAY_HEADERS.map((wd) => (
              <div key={wd}>{wd}</div>
            ))}
          </div>

          {/* 7-Column Calendar Cells */}
          <div className="grid grid-cols-7 gap-1.5">
            {report.cells.map((cell) => {
              const meta = STATUS_META[cell.status];
              const isSelected = activeDayCell?.date === cell.date && cell.inCurrentMonth;
              return (
                <button
                  key={cell.date}
                  type="button"
                  disabled={!cell.inCurrentMonth}
                  onClick={() => setSelectedDate(cell.date)}
                  aria-label={`${cell.date}, ${meta.label}, ${cell.totalHours} hours`}
                  className={`min-h-[68px] sm:min-h-[78px] rounded-xl border p-2 text-left transition-all flex flex-col justify-between ${
                    !cell.inCurrentMonth
                      ? 'border-transparent bg-neutral-50/40 text-neutral-300 cursor-default'
                      : `${meta.cellClass} cursor-pointer ${
                          isSelected ? 'ring-2 ring-[#E10613] ring-offset-1 border-[#E10613]' : ''
                        }`
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span
                      className={`font-mono text-xs font-bold tabular-nums ${
                        !cell.inCurrentMonth
                          ? 'text-neutral-300'
                          : cell.isToday
                            ? 'text-[#E10613]'
                            : 'text-neutral-900'
                      }`}
                    >
                      {cell.dayOfMonth}
                    </span>
                    {cell.inCurrentMonth && (
                      <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                    )}
                  </div>

                  {cell.inCurrentMonth && (
                    <div className="mt-1 space-y-0.5 tabular-nums">
                      {cell.logs.length > 0 ? (
                        <>
                          <p className={`text-[11px] font-semibold leading-tight ${meta.textClass}`}>
                            {selectedEmployeeId === 'all' && !isEmployee
                              ? `${cell.presentEmployeeCount}/${cell.totalEmployeeCount}`
                              : `${cell.totalHours}h`}
                          </p>
                          <p className="hidden sm:block text-[10px] text-neutral-500 truncate">
                            {selectedEmployeeId === 'all' && !isEmployee
                              ? `${cell.totalHours}h total`
                              : cell.logs[0]?.workMode}
                          </p>
                        </>
                      ) : (
                        <p className="text-[10px] text-neutral-400 truncate">
                          {cell.isWeekend ? 'Off' : cell.isFuture ? '—' : 'Absent'}
                        </p>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Right Panel: Selected Date Shift Inspector */}
        <aside className="lg:col-span-4 rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between border-b border-neutral-200 pb-3.5">
            <div>
              <p className="text-[11px] font-semibold text-[#E10613]">Selected Day Breakdown</p>
              <h3 className="mt-0.5 font-display text-base font-bold text-neutral-950 tabular-nums">
                {activeDayCell
                  ? new Date(`${activeDayCell.date}T12:00:00`).toLocaleDateString('en-IN', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'Select a date'}
              </h3>
            </div>
            <Clock className="h-4 w-4 text-neutral-400" />
          </div>

          {activeDayCell && (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="text-neutral-500">Day Status</span>
                <span className={`font-semibold ${STATUS_META[activeDayCell.status].textClass}`}>
                  {STATUS_META[activeDayCell.status].label}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs tabular-nums">
                <span className="text-neutral-500">Logged Duration</span>
                <span className="font-mono font-bold text-neutral-950">{activeDayCell.totalHours} hrs</span>
              </div>

              <div className="border-t border-neutral-100 pt-3.5 space-y-3">
                {activeDayCell.logs.length === 0 ? (
                  <p className="rounded-xl border border-neutral-100 bg-neutral-50 p-4 text-center text-xs text-neutral-500">
                    {activeDayCell.isWeekend
                      ? 'Scheduled weekend — no shifts logged.'
                      : activeDayCell.isFuture
                        ? 'Upcoming date — no attendance recorded yet.'
                        : 'No clock-in logs recorded for this date.'}
                  </p>
                ) : (
                  activeDayCell.logs.map((log) => (
                    <div
                      key={log.id}
                      className="rounded-xl border border-neutral-200 bg-neutral-50/60 p-3 text-xs space-y-1 tabular-nums"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-neutral-950">{log.userName}</span>
                        <span
                          className={`font-semibold ${
                            log.status === 'active' ? 'text-[#E10613]' : 'text-emerald-700'
                          }`}
                        >
                          {log.status === 'active' ? 'Active' : `${(log.durationMinutes / 60).toFixed(1)}h`}
                        </span>
                      </div>
                      <p className="text-neutral-600">
                        {new Date(log.loginTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {log.logoffTime
                          ? ` – ${new Date(log.logoffTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : ' – Currently working'}
                      </p>
                      <p className="text-[11px] text-neutral-500 capitalize">Mode: {log.workMode}</p>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </aside>
      </div>

      {/* Employee Monthly Attendance Breakdown Table (Admin & Developer) */}
      {!isEmployee && report.employeeSummary.length > 0 && (
        <section className="rounded-2xl border border-neutral-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
            <div>
              <h3 className="font-display text-base font-bold text-neutral-950">
                Employee Monthly Attendance Summary ({report.monthLabel})
              </h3>
              <p className="text-xs text-neutral-500">
                Click any employee row to view their individual calendar grid above.
              </p>
            </div>
            <Users className="h-4 w-4 text-neutral-400" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
                <tr>
                  <th className="px-5 py-3 font-semibold">Employee</th>
                  <th className="px-4 py-3 font-semibold">Department</th>
                  <th className="px-4 py-3 font-semibold text-right">Present</th>
                  <th className="px-4 py-3 font-semibold text-right">Half Day</th>
                  <th className="px-4 py-3 font-semibold text-right">Absent</th>
                  <th className="px-4 py-3 font-semibold text-right">Office / Remote</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Hours</th>
                  <th className="px-4 py-3 font-semibold text-right">Avg / Day</th>
                  <th className="px-5 py-3 font-semibold text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 tabular-nums">
                {report.employeeSummary.map((row) => (
                  <tr
                    key={row.userId}
                    onClick={() => {
                      setSelectedEmployeeId(selectedEmployeeId === row.userId ? 'all' : row.userId);
                      setAiInsights(null);
                    }}
                    className={`cursor-pointer transition-colors ${
                      selectedEmployeeId === row.userId
                        ? 'bg-[#FEF2F2]/60'
                        : 'hover:bg-neutral-50/80'
                    }`}
                  >
                    <td className="px-5 py-3.5 font-semibold text-neutral-950">{row.userName}</td>
                    <td className="px-4 py-3.5 text-neutral-600">{row.department}</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-emerald-700">
                      {row.presentDays + row.activeDays}
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold text-amber-700">{row.halfDays}</td>
                    <td className="px-4 py-3.5 text-right font-semibold text-rose-700">{row.absentDays}</td>
                    <td className="px-4 py-3.5 text-right font-mono text-neutral-700">
                      {row.officeDays} / {row.remoteDays}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold text-neutral-900">
                      {row.totalHours.toFixed(1)}h
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-neutral-600">
                      {row.avgHoursPerPresentDay.toFixed(1)}h
                    </td>
                    <td className="px-5 py-3.5 text-right font-mono font-bold text-[#E10613]">
                      {row.attendanceRatePercent}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
