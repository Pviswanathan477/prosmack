import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Play,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { UserAccount, UserRole, WorkScheduleBlock, WorkScheduleStatus } from '../types';
import {
  formatWeekRangeLabel,
  getDayNameForIsoDate,
  getWeekDays,
  getWeekStartIso,
  isDateInWorkWeek,
  shiftIsoWeek,
  summarizeScheduleProgress,
} from '../utils/workSchedule';

interface WorkSchedulePanelProps {
  mode: 'admin' | 'employee';
  currentUser: UserAccount;
  users?: UserAccount[];
  schedules: WorkScheduleBlock[];
  onRefresh: () => Promise<void>;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

const STATUS_META: Record<WorkScheduleStatus, { label: string; textClass: string }> = {
  scheduled: { label: 'Scheduled', textClass: 'text-neutral-600' },
  in_progress: { label: 'In Progress', textClass: 'text-amber-700' },
  completed: { label: 'Completed', textClass: 'text-emerald-700' },
  blocked: { label: 'Blocked', textClass: 'text-[#E10613]' },
};

export const WorkSchedulePanel: React.FC<WorkSchedulePanelProps> = ({
  mode,
  currentUser,
  users = [],
  schedules,
  onRefresh,
  onToast,
}) => {
  const currentWeekStart = useMemo(() => getWeekStartIso(), []);
  const [selectedWeekStart, setSelectedWeekStart] = useState<string>(currentWeekStart);
  const [selectedDayFilter, setSelectedDayFilter] = useState<string>('all');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkScheduleStatus>('all');
  const [focusNote, setFocusNote] = useState('');
  const [autoFixingScope, setAutoFixingScope] = useState<string | null>(null);
  const [lastScheduleSummary, setLastScheduleSummary] = useState<string>('');
  const [updatingBlockId, setUpdatingBlockId] = useState<string | null>(null);
  const [deletingBlockId, setDeletingBlockId] = useState<string | null>(null);
  const [draftProgress, setDraftProgress] = useState<Record<string, number>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});

  const weekDays = useMemo(() => getWeekDays(selectedWeekStart), [selectedWeekStart]);
  const weekRangeLabel = useMemo(
    () => formatWeekRangeLabel(selectedWeekStart),
    [selectedWeekStart]
  );

  const activeEmployees = useMemo(() => {
    if (mode === 'employee') return [currentUser];
    return users.filter((u) => u.role === UserRole.EMPLOYEE && u.active !== false);
  }, [mode, currentUser, users]);

  const scopedEmployees = useMemo(() => {
    if (mode === 'employee' || selectedEmployeeId === 'all') return activeEmployees;
    return activeEmployees.filter((e) => e.id === selectedEmployeeId);
  }, [mode, activeEmployees, selectedEmployeeId]);

  const weekBlocks = useMemo(() => {
    return schedules
      .filter((b) => {
        if (!isDateInWorkWeek(b.date, selectedWeekStart)) return false;
        if (mode === 'employee' && b.userId !== currentUser.id) return false;
        if (mode === 'admin' && selectedEmployeeId !== 'all' && b.userId !== selectedEmployeeId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [schedules, selectedWeekStart, mode, currentUser.id, selectedEmployeeId]);

  const visibleBlocks = useMemo(() => {
    return weekBlocks.filter((b) => {
      if (selectedDayFilter !== 'all' && b.date !== selectedDayFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      return true;
    });
  }, [weekBlocks, selectedDayFilter, statusFilter]);

  const summary = useMemo(
    () => summarizeScheduleProgress(weekBlocks, scopedEmployees),
    [weekBlocks, scopedEmployees]
  );

  const visibleSummary = useMemo(
    () => summarizeScheduleProgress(visibleBlocks, scopedEmployees),
    [visibleBlocks, scopedEmployees]
  );

  const handleAutoFixSchedule = async (targetEmpId: string = selectedEmployeeId) => {
    if (activeEmployees.length === 0) {
      onToast('Add at least one active employee in the Team tab before generating schedules.', 'error');
      return;
    }
    setAutoFixingScope(targetEmpId);
    try {
      const res = await apiRequest<{
        generatedCount: number;
        scheduleSummary: string;
      }>('/api/ai/schedule/auto-fix', {
        method: 'POST',
        body: JSON.stringify({
          weekStart: selectedWeekStart,
          employeeId: targetEmpId,
          focusNote: focusNote.trim() || undefined,
        }),
      });
      setLastScheduleSummary(res.scheduleSummary || '');
      await onRefresh();
      onToast(
        `Fixed ${res.generatedCount} weekly milestone${res.generatedCount === 1 ? '' : 's'} for Week of ${weekRangeLabel}.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to auto-fix weekly schedule.', 'error');
    } finally {
      setAutoFixingScope(null);
    }
  };

  const handleUpdateBlock = async (
    block: WorkScheduleBlock,
    patch: { status?: WorkScheduleStatus; progressPercent?: number; notes?: string }
  ) => {
    setUpdatingBlockId(block.id);
    try {
      await apiRequest(`/api/schedules/${block.id}/progress`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setDraftNotes((prev) => {
        const next = { ...prev };
        delete next[block.id];
        return next;
      });
      await onRefresh();
      onToast(
        patch.status === 'completed'
          ? `Marked "${block.taskTitle}" complete (100%).`
          : patch.status === 'blocked'
            ? `Flagged "${block.taskTitle}" as blocked.`
            : `Updated schedule progress for "${block.taskTitle}".`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update schedule progress.', 'error');
    } finally {
      setUpdatingBlockId(null);
    }
  };

  const handleDeleteBlock = async (block: WorkScheduleBlock) => {
    setDeletingBlockId(block.id);
    try {
      await apiRequest(`/api/schedules/${block.id}`, { method: 'DELETE' });
      await onRefresh();
      onToast(`Removed "${block.taskTitle}" from ${block.userName}'s weekly schedule.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove schedule item.', 'error');
    } finally {
      setDeletingBlockId(null);
    }
  };

  const formatShortDayDate = (isoDate: string) => {
    const parsed = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(parsed.getTime())) return isoDate;
    return parsed.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  };

  return (
    <div className="space-y-6">
      {/* Controls & Weekly Scheduler Header */}
      <section className="studio-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <p className="text-xs font-semibold text-[#E10613]">
              {mode === 'admin' ? 'Work Schedule & Progress' : 'My Schedule'}
            </p>
            <h2 className="mt-1 font-display text-xl font-bold tracking-tight text-neutral-950">
              Week of {weekRangeLabel}
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              {mode === 'admin'
                ? 'Automatically build week-based (Monday–Saturday) work schedules from open projects and track live completion progress.'
                : 'Your automated weekly work plan (Monday–Saturday). Update each milestone as you start or finish so management sees live progress.'}
            </p>
          </div>

          <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0">
            {/* Week Stepper */}
            <div className="inline-flex items-center rounded-xl border border-neutral-200/90 bg-neutral-50/70 p-1">
              <button
                type="button"
                aria-label="Previous week"
                onClick={() => {
                  setSelectedWeekStart((w) => shiftIsoWeek(w, -1));
                  setSelectedDayFilter('all');
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-white hover:text-neutral-950 cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <input
                aria-label="Select week"
                type="date"
                value={selectedWeekStart}
                onChange={(e) => {
                  if (e.target.value) {
                    setSelectedWeekStart(getWeekStartIso(e.target.value));
                    setSelectedDayFilter('all');
                  }
                }}
                className="bg-transparent px-2 text-xs font-mono font-semibold text-neutral-900 focus:outline-none tabular-nums"
              />
              <button
                type="button"
                aria-label="Next week"
                onClick={() => {
                  setSelectedWeekStart((w) => shiftIsoWeek(w, 1));
                  setSelectedDayFilter('all');
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-neutral-600 hover:bg-white hover:text-neutral-950 cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {selectedWeekStart !== currentWeekStart && (
              <button
                type="button"
                onClick={() => {
                  setSelectedWeekStart(currentWeekStart);
                  setSelectedDayFilter('all');
                }}
                className="min-h-[40px] rounded-xl border border-neutral-200/90 bg-white px-3 text-xs font-semibold text-neutral-700 hover:border-neutral-900 hover:text-neutral-950 whitespace-nowrap cursor-pointer"
              >
                This Week
              </button>
            )}

            {mode === 'admin' && (
              <button
                type="button"
                disabled={autoFixingScope !== null || activeEmployees.length === 0}
                onClick={() => handleAutoFixSchedule(selectedEmployeeId)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#E10613] px-4 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(225,6,19,0.2)] hover:bg-[#B5000E] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
              >
                {autoFixingScope !== null ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>
                  {autoFixingScope !== null ? 'Fixing Weekly Schedule...' : 'Auto-Fix Weekly Schedule'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Day-of-Week Quick Filter Strip (Monday–Saturday) */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-neutral-100 pt-3.5">
          <button
            type="button"
            onClick={() => setSelectedDayFilter('all')}
            className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              selectedDayFilter === 'all'
                ? 'bg-neutral-950 text-white'
                : 'border border-neutral-200/80 bg-neutral-50/70 text-neutral-600 hover:bg-white hover:text-neutral-950'
            }`}
          >
            Full Week ({weekBlocks.length})
          </button>
          {weekDays.map((day) => {
            const count = weekBlocks.filter((b) => b.date === day.date).length;
            return (
              <button
                key={day.date}
                type="button"
                onClick={() => setSelectedDayFilter(day.date)}
                className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap tabular-nums cursor-pointer ${
                  selectedDayFilter === day.date
                    ? 'bg-[#E10613] text-white'
                    : 'border border-neutral-200/80 bg-white text-neutral-600 hover:border-neutral-400 hover:text-neutral-950'
                }`}
              >
                {day.dayLabel} ({count})
              </button>
            );
          })}
        </div>

        {/* Admin Filter Row + Optional Weekly Focus Note */}
        <div className="flex flex-col gap-3 border-t border-neutral-100 pt-3.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {mode === 'admin' && (
              <select
                aria-label="Filter schedule by employee"
                value={selectedEmployeeId}
                onChange={(e) => setSelectedEmployeeId(e.target.value)}
                className="min-h-[38px] rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-1.5 text-xs font-semibold text-neutral-900 focus:border-[#E10613] focus:bg-white focus:outline-none"
              >
                <option value="all">All Active Employees ({activeEmployees.length})</option>
                {activeEmployees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} — {emp.designation}
                  </option>
                ))}
              </select>
            )}

            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-neutral-200/80 bg-neutral-50/80 p-1">
              {(
                [
                  ['all', `All (${weekBlocks.length})`],
                  ['scheduled', `Scheduled (${summary.scheduledBlocks})`],
                  ['in_progress', `In Progress (${summary.inProgressBlocks})`],
                  ['completed', `Completed (${summary.completedBlocks})`],
                  ['blocked', `Blocked (${summary.blockedBlocks})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === key
                      ? 'bg-neutral-950 text-white'
                      : 'text-neutral-600 hover:bg-white hover:text-neutral-950'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {mode === 'admin' && (
            <div className="flex-1 lg:max-w-md">
              <input
                aria-label="Schedule focus note"
                type="text"
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
                placeholder="Optional weekly focus note (e.g., finish client launch drafts by Thursday)..."
                className="w-full min-h-[38px] rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-1.5 text-xs text-neutral-900 focus:border-[#E10613] focus:bg-white focus:outline-none"
              />
            </div>
          )}
        </div>

        {lastScheduleSummary && (
          <div className="flex items-start gap-2 rounded-xl border border-neutral-200/80 bg-neutral-50/80 px-3.5 py-2.5 text-xs text-neutral-700">
            <CalendarDays className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E10613]" />
            <span>{lastScheduleSummary}</span>
          </div>
        )}
      </section>

      {/* 4-Tile Weekly Schedule Progress KPI Strip */}
      <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
        <div className="studio-card rounded-2xl p-5">
          <p className="text-xs font-medium text-neutral-500">Weekly Progress</p>
          <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-neutral-950 tabular-nums">
            {summary.overallProgressPercent}%
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
            <div
              className="h-full rounded-full bg-[#E10613] transition-all duration-300"
              style={{ width: `${summary.overallProgressPercent}%` }}
            />
          </div>
        </div>

        <div className="studio-card rounded-2xl p-5">
          <p className="text-xs font-medium text-neutral-500">Completed Milestones</p>
          <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-emerald-700 tabular-nums">
            {summary.completedBlocks}
            <span className="text-base font-semibold text-neutral-400"> / {summary.totalBlocks}</span>
          </p>
          <p className="mt-1 text-[11px] text-neutral-400">Finished this week</p>
        </div>

        <div className="studio-card rounded-2xl p-5">
          <p className="text-xs font-medium text-neutral-500">Active &amp; Blocked</p>
          <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-amber-700 tabular-nums">
            {summary.inProgressBlocks}
            <span className="text-base font-semibold text-neutral-400"> active</span>
          </p>
          <p className="mt-1 text-[11px] text-neutral-400 tabular-nums">
            {summary.blockedBlocks} blocked · {summary.scheduledBlocks} queued
          </p>
        </div>

        <div className="studio-card rounded-2xl p-5">
          <p className="text-xs font-medium text-neutral-500">Scheduled Workdays</p>
          <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-neutral-950 tabular-nums">
            {summary.scheduledDaysCount}
            <span className="text-base font-semibold text-neutral-400"> / 6</span>
          </p>
          <p className="mt-1 text-[11px] text-neutral-400">Monday–Saturday plan</p>
        </div>
      </section>

      {/* Weekly Schedule Progress Board By Employee */}
      {activeEmployees.length === 0 ? (
        <div className="studio-card rounded-2xl p-10 text-center space-y-2">
          <Calendar className="mx-auto h-7 w-7 text-neutral-400" />
          <p className="font-display text-sm font-bold text-neutral-900">No active employees yet</p>
          <p className="text-xs text-neutral-500">
            Create employee accounts in the Team tab first to automatically build their weekly work schedules.
          </p>
        </div>
      ) : weekBlocks.length === 0 ? (
        <div className="studio-card rounded-2xl p-10 text-center space-y-3">
          <CalendarDays className="mx-auto h-7 w-7 text-neutral-400" />
          <p className="font-display text-base font-bold text-neutral-950">
            No weekly schedule fixed for {weekRangeLabel}
          </p>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-neutral-500">
            {mode === 'admin'
              ? 'Click below to automatically generate a Monday–Saturday weekly work plan from active projects, priorities, and due dates.'
              : 'Your manager has not fixed a weekly work schedule for this week yet. Check back soon or switch weeks above.'}
          </p>
          {mode === 'admin' && (
            <button
              type="button"
              disabled={autoFixingScope !== null}
              onClick={() => handleAutoFixSchedule(selectedEmployeeId)}
              className="mt-1 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-neutral-950 px-5 py-2 text-xs font-semibold text-white hover:bg-[#E10613] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {autoFixingScope !== null ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Auto-Fix Weekly Schedule</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {visibleSummary.employees.map((emp) => {
            if ((statusFilter !== 'all' || selectedDayFilter !== 'all') && emp.blocks.length === 0) {
              return null;
            }
            const fullEmpSummary =
              summary.employees.find((e) => e.userId === emp.userId) || emp;

            return (
              <section key={emp.userId} className="studio-card rounded-2xl overflow-hidden">
                {/* Employee Weekly Progress Header */}
                <div className="flex flex-col gap-3 border-b border-neutral-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <h3 className="font-display text-base font-bold text-neutral-950">
                        {emp.userName}
                      </h3>
                      <span aria-hidden="true" className="text-neutral-300">·</span>
                      <span className="text-xs font-medium text-neutral-600">{emp.userDesignation}</span>
                      <span aria-hidden="true" className="text-neutral-300">·</span>
                      <span className="text-xs text-neutral-400">{emp.userDepartment}</span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-500 tabular-nums">
                      {fullEmpSummary.completedBlocks} of {fullEmpSummary.totalBlocks} milestones completed
                      {' · '}
                      {fullEmpSummary.scheduledDaysCount} scheduled day{fullEmpSummary.scheduledDaysCount === 1 ? '' : 's'}
                    </p>
                  </div>

                  <div className="flex items-center gap-4 shrink-0">
                    <div className="w-36">
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-neutral-500">Week Progress</span>
                        <span className="font-mono text-neutral-950 tabular-nums">
                          {fullEmpSummary.progressPercent}%
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            fullEmpSummary.progressPercent >= 100
                              ? 'bg-emerald-600'
                              : fullEmpSummary.blockedBlocks > 0
                                ? 'bg-[#E10613]'
                                : 'bg-neutral-950'
                          }`}
                          style={{ width: `${fullEmpSummary.progressPercent}%` }}
                        />
                      </div>
                    </div>

                    {mode === 'admin' && (
                      <button
                        type="button"
                        disabled={autoFixingScope !== null}
                        onClick={() => handleAutoFixSchedule(emp.userId)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-neutral-200/90 bg-white px-3 py-1.5 text-[11px] font-semibold text-neutral-700 hover:border-neutral-900 hover:text-neutral-950 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                      >
                        {autoFixingScope === emp.userId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3 text-[#E10613]" />
                        )}
                        <span>Re-Fix Week</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Hairline-Divided Weekly Day Milestone Rows (No Hour Slots) */}
                {emp.blocks.length === 0 ? (
                  <p className="px-5 py-6 text-xs text-neutral-500">
                    No weekly milestones scheduled for {emp.userName} in this view.
                  </p>
                ) : (
                  <div className="divide-y divide-neutral-100">
                    {emp.blocks.map((block) => {
                      const statusMeta = STATUS_META[block.status];
                      const currentPct = draftProgress[block.id] ?? block.progressPercent;
                      const currentNote = draftNotes[block.id] ?? block.notes;
                      const isBusy = updatingBlockId === block.id || deletingBlockId === block.id;
                      const dayName = block.dayOfWeek || getDayNameForIsoDate(block.date);

                      return (
                        <div
                          key={block.id}
                          className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-start lg:justify-between hover:bg-neutral-50/60 transition-colors"
                        >
                          {/* Left: Day of Week Column + Milestone Details */}
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-5 min-w-0 flex-1">
                            <div className="sm:w-40 shrink-0">
                              <p className="font-display text-xs font-bold text-neutral-950 whitespace-nowrap">
                                {dayName}
                              </p>
                              <p className="mt-0.5 font-mono text-[11px] text-neutral-500 tabular-nums whitespace-nowrap">
                                {formatShortDayDate(block.date)}
                                {' · '}
                                <span className="capitalize">{block.priority} priority</span>
                              </p>
                            </div>

                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <p className="text-sm font-bold text-neutral-950">{block.taskTitle}</p>
                                <span aria-hidden="true" className="text-neutral-300">·</span>
                                <span className="text-xs font-medium text-neutral-500">
                                  {block.clientOrProject}
                                </span>
                                <span aria-hidden="true" className="text-neutral-300">·</span>
                                <span className={`text-xs font-semibold ${statusMeta.textClass}`}>
                                  {statusMeta.label} ({block.progressPercent}%)
                                </span>
                              </div>
                              {block.notes && (
                                <p className="text-xs leading-relaxed text-neutral-600">{block.notes}</p>
                              )}
                              {block.aiRationale && (
                                <p className="text-[11px] text-neutral-400">
                                  Schedule Note: {block.aiRationale}
                                </p>
                              )}
                            </div>
                          </div>

                          {/* Right: Live Progress Controls */}
                          <div className="flex flex-col gap-2.5 lg:w-80 shrink-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy || block.status === 'in_progress'}
                                onClick={() =>
                                  handleUpdateBlock(block, {
                                    status: 'in_progress',
                                    progressPercent: Math.max(25, currentPct === 100 ? 50 : currentPct),
                                    notes: currentNote,
                                  })
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-neutral-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-800 hover:border-amber-600 hover:text-amber-700 disabled:opacity-45 cursor-pointer"
                              >
                                <Play className="h-3 w-3" />
                                <span>Start</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy || block.status === 'completed'}
                                onClick={() =>
                                  handleUpdateBlock(block, {
                                    status: 'completed',
                                    progressPercent: 100,
                                    notes: currentNote,
                                  })
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-neutral-950 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-45 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3 w-3" />
                                <span>Complete</span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy || block.status === 'blocked'}
                                onClick={() =>
                                  handleUpdateBlock(block, {
                                    status: 'blocked',
                                    progressPercent: currentPct,
                                    notes: currentNote,
                                  })
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-neutral-200/90 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-700 hover:border-[#E10613] hover:text-[#E10613] disabled:opacity-45 cursor-pointer"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                <span>Blocker</span>
                              </button>

                              {mode === 'admin' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-label={`Remove scheduled milestone ${block.taskTitle}`}
                                  onClick={() => handleDeleteBlock(block)}
                                  className="ml-auto inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-neutral-400 hover:bg-red-50 hover:text-red-700 disabled:opacity-45 cursor-pointer"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>

                            {/* Progress Slider + Quick Save */}
                            <div className="flex items-center gap-2">
                              <input
                                aria-label={`Progress percentage for ${block.taskTitle}`}
                                type="range"
                                min={0}
                                max={100}
                                step={5}
                                value={currentPct}
                                onChange={(e) =>
                                  setDraftProgress((prev) => ({
                                    ...prev,
                                    [block.id]: Number(e.target.value),
                                  }))
                                }
                                className="h-1.5 flex-1 accent-[#E10613] cursor-pointer"
                              />
                              <span className="w-9 text-right font-mono text-[11px] font-bold text-neutral-800 tabular-nums">
                                {currentPct}%
                              </span>
                              {currentPct !== block.progressPercent && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    handleUpdateBlock(block, {
                                      progressPercent: currentPct,
                                      notes: currentNote,
                                    })
                                  }
                                  className="rounded-lg bg-[#E10613] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
                                >
                                  Save
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
