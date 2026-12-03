import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  LogIn,
  LogOut,
  Paperclip,
  Send,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { AttendanceCalendarReport } from './AttendanceCalendarReport';
import { DocumentViewerModal } from './DocumentViewerModal';
import { GoogleDriveBar } from './GoogleDriveBar';
import { WorkSchedulePanel } from './WorkSchedulePanel';
import { apiRequest, getAuthToken } from '../lib/api';
import { saveSealedCheckpoint } from '../lib/workspaceCache';
import {
  deleteDriveFile,
  getDriveAccessToken,
  getDriveAuthState,
  subscribeDriveAuth,
  uploadFileToProjectDriveFolder,
} from '../lib/googleDrive';
import {
  AttendanceLog,
  DailyProgressReport,
  EmployeeControlSettings,
  TaskAttachment,
  TaskItem,
  TaskStatus,
  UserAccount,
  WorkScheduleBlock,
} from '../types';
import { calculateTaskDuration, evaluateNoonReportWindow } from '../utils/crmLogic';
import {
  classifyDocumentViewerKind,
  formatFileSize,
  getFileTypeBadge,
  resolveEmployeeDateProjectPath,
} from '../utils/driveHelpers';
import { evaluateEmployeeNoonAlert } from '../utils/workloadRules';

interface EmployeeCrmPanelProps {
  currentUser: UserAccount;
  tasks: TaskItem[];
  workSchedules: WorkScheduleBlock[];
  attendanceLogs: AttendanceLog[];
  dailyReports: DailyProgressReport[];
  employeeControls: EmployeeControlSettings;
  onRefresh: () => Promise<void>;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  [TaskStatus.ASSIGNED]: 'Assigned',
  [TaskStatus.IN_PROGRESS]: 'In Progress',
  [TaskStatus.SUBMITTED]: 'Submitted for Review',
  [TaskStatus.CORRECTION_REQUESTED]: 'Correction Needed',
  [TaskStatus.RESUBMITTED]: 'Correction Resubmitted',
  [TaskStatus.APPROVED]: 'Approved',
  [TaskStatus.TRASHED]: 'Trashed',
};

export const EmployeeCrmPanel: React.FC<EmployeeCrmPanelProps> = ({
  currentUser,
  tasks,
  workSchedules,
  attendanceLogs,
  dailyReports,
  employeeControls,
  onRefresh,
  onToast,
}) => {
  const [employeeTab, setEmployeeTab] = useState<'workspace' | 'schedule' | 'attendance'>('workspace');
  const [taskFilter, setTaskFilter] = useState<'all' | 'active' | 'correction' | 'submitted' | 'approved'>('all');
  const [workMode, setWorkMode] = useState<'office' | 'remote' | 'field'>('office');
  const [clockBusy, setClockBusy] = useState(false);

  // Per-task interactive state
  const [draftProgress, setDraftProgress] = useState<Record<string, number>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [uploadingTaskId, setUploadingTaskId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{
    taskId: string;
    currentFileIndex: number;
    totalFiles: number;
    currentFileName: string;
    percent: number;
    targetLabel: string;
  } | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);
  const [viewerState, setViewerState] = useState<{
    attachments: TaskAttachment[];
    initialIndex: number;
    taskTitle: string;
  } | null>(null);
  const [pendingDeleteAtt, setPendingDeleteAtt] = useState<{
    taskId: string;
    attachment: TaskAttachment;
  } | null>(null);
  const [deleteAttBusy, setDeleteAttBusy] = useState(false);

  // Post-12:00 PM Daily Progress Report form
  const [reportStatus, setReportStatus] = useState('');
  const [reportProgress, setReportProgress] = useState(80);
  const [reportBrief, setReportBrief] = useState('');
  const [reportAdditionalNotes, setReportAdditionalNotes] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);
  const [aiReportBusy, setAiReportBusy] = useState(false);

  const activeSession = useMemo(
    () => attendanceLogs.find((l) => l.userId === currentUser.id && l.status === 'active'),
    [attendanceLogs, currentUser.id]
  );

  const [clockTick, setClockTick] = useState(() => Date.now());
  const [driveConnected, setDriveConnected] = useState(() => getDriveAuthState().connected);

  useEffect(() => {
    return subscribeDriveAuth((state) => setDriveConnected(state.connected));
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setClockTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const noonWindow = evaluateNoonReportWindow(new Date(clockTick));
  const noonAlertStatus = useMemo(
    () =>
      evaluateEmployeeNoonAlert({
        userId: currentUser.id,
        dailyReports,
        now: new Date(clockTick),
      }),
    [currentUser.id, dailyReports, clockTick]
  );

  const jumpToDailyReportForm = () => {
    const input = document.getElementById('daily-status');
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input.focus();
    }
  };

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (taskFilter === 'all') return t.status !== TaskStatus.TRASHED;
      if (taskFilter === 'active') return t.status === TaskStatus.ASSIGNED || t.status === TaskStatus.IN_PROGRESS;
      if (taskFilter === 'correction') return t.status === TaskStatus.CORRECTION_REQUESTED;
      if (taskFilter === 'submitted') return t.status === TaskStatus.SUBMITTED || t.status === TaskStatus.RESUBMITTED;
      if (taskFilter === 'approved') return t.status === TaskStatus.APPROVED;
      return true;
    });
  }, [tasks, taskFilter]);

  const handleClockToggle = async () => {
    setClockBusy(true);
    try {
      if (activeSession) {
        await apiRequest('/api/attendance/clock-out', { method: 'POST' });
        await onRefresh();
        onToast('Logged off work shift. Hours recorded.');
      } else {
        await apiRequest('/api/attendance/clock-in', {
          method: 'POST',
          body: JSON.stringify({ workMode }),
        });
        await onRefresh();
        onToast(`Logged in for ${workMode} work shift.`);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Attendance update failed.', 'error');
    } finally {
      setClockBusy(false);
    }
  };

  const handleUpdateTaskProgress = async (task: TaskItem, submitForReview: boolean) => {
    setBusyTaskId(task.id);
    const pct = draftProgress[task.id] ?? task.progressPercent;
    const note = draftNotes[task.id] ?? '';
    try {
      await apiRequest(`/api/tasks/${task.id}/progress`, {
        method: 'PATCH',
        body: JSON.stringify({
          progressPercent: submitForReview ? 100 : pct,
          note,
          submitForReview,
        }),
      });
      setDraftNotes((prev) => ({ ...prev, [task.id]: '' }));
      await onRefresh();
      onToast(
        submitForReview
          ? task.status === TaskStatus.CORRECTION_REQUESTED
            ? 'Correction resubmitted to Admin.'
            : 'Task marked complete and submitted for review.'
          : `Progress updated to ${pct}%.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update task.', 'error');
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleMultiFileAttach = async (taskId: string, fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0) return;

    const targetTask = tasks.find((t) => t.id === taskId);
    const uploadDate = new Date();
    const hierarchy = resolveEmployeeDateProjectPath(
      currentUser.name,
      targetTask?.clientOrProject,
      targetTask?.title,
      uploadDate
    );

    setUploadingTaskId(taskId);

    try {
      // Upload directly to Google Drive (<Employee Name>/<DD-MM-YYYY>/<Project Name>) when signed in
      if (getDriveAccessToken()) {
        const uploadedRecords = [];
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          setUploadProgress({
            taskId,
            currentFileIndex: i + 1,
            totalFiles: files.length,
            currentFileName: file.name,
            percent: 0,
            targetLabel: `Google Drive / ${hierarchy.fullPath}`,
          });

          const driveRes = await uploadFileToProjectDriveFolder(
            file,
            hierarchy.employeeFolder,
            hierarchy.projectFolder,
            (pct) => {
              setUploadProgress({
                taskId,
                currentFileIndex: i + 1,
                totalFiles: files.length,
                currentFileName: file.name,
                percent: pct,
                targetLabel: `Google Drive / ${hierarchy.fullPath}`,
              });
            },
            uploadDate
          );

          uploadedRecords.push(driveRes);
        }

        await apiRequest(`/api/tasks/${taskId}/attachments/drive`, {
          method: 'POST',
          body: JSON.stringify({ files: uploadedRecords }),
        });

        await onRefresh();
        onToast(
          files.length === 1
            ? `Uploaded "${files[0].name}" to Google Drive: ${hierarchy.fullPath}.`
            : `Uploaded ${files.length} files to Google Drive: ${hierarchy.fullPath}.`
        );
      } else {
        const formData = new FormData();
        formData.append('projectFolder', hierarchy.projectFolder);
        for (const file of files) {
          formData.append('files', file, file.name);
        }

        setUploadProgress({
          taskId,
          currentFileIndex: 1,
          totalFiles: files.length,
          currentFileName: files.length === 1 ? files[0].name : `${files.length} files`,
          percent: 0,
          targetLabel: hierarchy.fullPath,
        });

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', `/api/tasks/${taskId}/attachments/upload`, true);
          const token = getAuthToken();
          if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);

          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable && evt.total > 0) {
              const pct = Math.min(99, Math.round((evt.loaded / evt.total) * 100));
              setUploadProgress({
                taskId,
                currentFileIndex: files.length,
                totalFiles: files.length,
                currentFileName: files.length === 1 ? files[0].name : `${files.length} files`,
                percent: pct,
                targetLabel: hierarchy.fullPath,
              });
            }
          };

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              try {
                const parsed = JSON.parse(xhr.responseText) as {
                  sealedCheckpoint?: string;
                  savedAt?: number;
                };
                if (typeof parsed?.sealedCheckpoint === 'string' && typeof parsed?.savedAt === 'number') {
                  void saveSealedCheckpoint(parsed.sealedCheckpoint, parsed.savedAt).finally(resolve);
                  return;
                }
              } catch {
                // Ignore optional checkpoint parse
              }
              resolve();
            } else {
              let errText = `Upload failed (${xhr.status})`;
              try {
                const parsed = JSON.parse(xhr.responseText) as { error?: string };
                if (parsed?.error) errText = parsed.error;
              } catch {
                // Ignore parse error
              }
              reject(new Error(errText));
            }
          };

          xhr.onerror = () => reject(new Error('Network error while uploading files.'));
          xhr.send(formData);
        });

        await onRefresh();
        onToast(
          files.length === 1
            ? `Saved "${files[0].name}" locally (${hierarchy.fullPath}). It will move to Google Drive automatically once you sign in with Google.`
            : `Saved ${files.length} files locally (${hierarchy.fullPath}). They will move to Google Drive automatically once you sign in with Google.`
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'File upload failed.', 'error');
    } finally {
      setUploadingTaskId(null);
      setUploadProgress(null);
    }
  };

  const handleConfirmDeleteAttachment = async () => {
    if (!pendingDeleteAtt) return;
    setDeleteAttBusy(true);
    try {
      const { taskId, attachment } = pendingDeleteAtt;
      if (attachment.storageProvider === 'google_drive' && attachment.driveFileId && getDriveAccessToken()) {
        await deleteDriveFile(attachment.driveFileId);
      }
      await apiRequest(`/api/tasks/${taskId}/attachments/${attachment.id}`, { method: 'DELETE' });
      setPendingDeleteAtt(null);
      await onRefresh();
      onToast(
        attachment.storageProvider === 'google_drive'
          ? `Removed "${attachment.fileName}" from Google Drive and this task.`
          : `Removed "${attachment.fileName}".`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete attachment.', 'error');
    } finally {
      setDeleteAttBusy(false);
    }
  };

  const handleDailyReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportStatus.trim() || !reportBrief.trim()) {
      onToast('Please enter both your updated status and brief description.', 'error');
      return;
    }
    setSubmittingReport(true);
    try {
      await apiRequest('/api/daily-reports', {
        method: 'POST',
        body: JSON.stringify({
          updatedStatus: reportStatus.trim(),
          overallProgressPercent: reportProgress,
          briefDescription: reportBrief.trim(),
          additionalNotes: reportAdditionalNotes.trim(),
          relatedTaskIds: tasks.filter((t) => t.status !== TaskStatus.APPROVED).map((t) => t.id),
        }),
      });
      setReportStatus('');
      setReportBrief('');
      setReportAdditionalNotes('');
      await onRefresh();
      onToast('Daily progress report submitted and manager notified.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to submit daily report.', 'error');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleDraftReportWithAi = async () => {
    setAiReportBusy(true);
    try {
      const res = await apiRequest<{
        suggestion: {
          updatedStatus?: string;
          briefDescription?: string;
          additionalNotes?: string;
          suggestedProgressPercent?: number;
        };
      }>('/api/ai/task-assist', {
        method: 'POST',
        body: JSON.stringify({ mode: 'daily_report' }),
      });
      if (res.suggestion?.updatedStatus) setReportStatus(res.suggestion.updatedStatus);
      if (res.suggestion?.briefDescription) setReportBrief(res.suggestion.briefDescription);
      if (res.suggestion?.additionalNotes) setReportAdditionalNotes(res.suggestion.additionalNotes);
      if (typeof res.suggestion?.suggestedProgressPercent === 'number') {
        setReportProgress(res.suggestion.suggestedProgressPercent);
      }
      onToast('Daily progress report drafted by Prosmack AI. Review and submit when ready.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Prosmack AI draft failed.', 'error');
    } finally {
      setAiReportBusy(false);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Employee Header & Tab Switcher */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between xl:gap-6">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#E10613]">Employee Desk</p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950">
            Welcome, {String(currentUser.name || 'Team Member').split(' ')[0]}
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Track daily shift hours, upload deliverables to Google Drive, and file your 12 PM progress report.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Employee workspace views"
          className="shrink-0 self-start xl:mt-1 rounded-full border border-neutral-200/90 bg-neutral-100/90 p-1 shadow-[inset_0_1px_2px_rgba(10,10,16,0.08),0_1px_2px_rgba(255,255,255,0.9)] max-w-full overflow-x-auto"
        >
          <div className="relative grid grid-cols-3 items-center">
            {/* Sliding Active Obsidian Toggle Thumb */}
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-b from-[#1E1F27] to-[#0B0C10] shadow-[0_3px_10px_rgba(10,10,16,0.22),inset_0_1px_0_rgba(255,255,255,0.14)] ring-1 ring-black/15 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                employeeTab === 'workspace'
                  ? 'translate-x-0'
                  : employeeTab === 'schedule'
                    ? 'translate-x-full'
                    : 'translate-x-[200%]'
              }`}
            />

            <button
              type="button"
              role="tab"
              aria-selected={employeeTab === 'workspace'}
              onClick={() => setEmployeeTab('workspace')}
              className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full px-3 sm:px-3.5 py-1 text-xs font-semibold transition-colors duration-200 whitespace-nowrap cursor-pointer ${
                employeeTab === 'workspace'
                  ? 'text-white'
                  : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              <LayoutGrid
                className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                  employeeTab === 'workspace' ? 'text-[#FF3B47]' : 'text-neutral-400'
                }`}
              />
              <span>Daily Workspace</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={employeeTab === 'schedule'}
              onClick={() => setEmployeeTab('schedule')}
              className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full px-3 sm:px-3.5 py-1 text-xs font-semibold transition-colors duration-200 whitespace-nowrap cursor-pointer ${
                employeeTab === 'schedule'
                  ? 'text-white'
                  : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              <Clock
                className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                  employeeTab === 'schedule' ? 'text-[#FF3B47]' : 'text-neutral-400'
                }`}
              />
              <span>My Schedule</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={employeeTab === 'attendance'}
              onClick={() => setEmployeeTab('attendance')}
              className={`relative z-10 inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-full px-3 sm:px-3.5 py-1 text-xs font-semibold transition-colors duration-200 whitespace-nowrap cursor-pointer ${
                employeeTab === 'attendance'
                  ? 'text-white'
                  : 'text-neutral-600 hover:text-neutral-950'
              }`}
            >
              <Calendar
                className={`h-3.5 w-3.5 shrink-0 transition-colors ${
                  employeeTab === 'attendance' ? 'text-[#FF3B47]' : 'text-neutral-400'
                }`}
              />
              <span>Attendance</span>
            </button>
          </div>
        </div>
      </div>

      <GoogleDriveBar onToast={onToast} />

      {employeeTab === 'schedule' ? (
        <WorkSchedulePanel
          mode="employee"
          currentUser={currentUser}
          schedules={workSchedules}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      ) : employeeTab === 'attendance' ? (
        <AttendanceCalendarReport
          currentUser={currentUser}
          users={[currentUser]}
          attendanceLogs={attendanceLogs}
          canExport={true}
          onToast={onToast}
        />
      ) : (
        <div className="space-y-6">
          {/* Daily 12:00 PM Project Progress Report Alert Banner */}
          {noonAlertStatus.isDueNow && employeeControls.canSubmitDailyReports && (
            <section
              role="alert"
              className="flex flex-col gap-3 rounded-2xl border border-[#E10613]/35 bg-[#FEF2F2] px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E10613] text-white">
                  <BellRing className="h-4 w-4" />
                </span>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wide text-[#E10613]">
                    Daily 12:00 PM Project Progress Alert
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-neutral-950">
                    Please submit today&apos;s project progress report now.
                  </p>
                  <p className="mt-0.5 text-xs text-neutral-600">
                    Every employee must report project progress at 12:00 PM daily so management stays updated.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={jumpToDailyReportForm}
                className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#E10613] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Submit 12 PM Report Now</span>
              </button>
            </section>
          )}

          {/* Top Row: Obsidian Work Login/Logoff Shift Card + Elevated 3-Stat Overview */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 rounded-2xl bg-[#101116] p-6 text-white shadow-[0_8px_28px_rgba(10,10,16,0.12)] flex flex-col justify-between">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-medium text-white/60">
                Work Attendance · {new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
              </p>
              <h2 className="mt-1.5 font-display text-xl sm:text-2xl font-extrabold tracking-tight text-white">
                {activeSession ? 'Currently Clocked In' : 'Ready to Start Your Shift'}
              </h2>
              <p className="mt-1 text-xs text-white/70 tabular-nums">
                {activeSession
                  ? `Clocked in at ${new Date(activeSession.loginTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · Mode: ${activeSession.workMode}`
                  : 'Select work mode and tap Log In Work to track daily shift hours.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {employeeControls.canClockAttendance ? (
                <>
                  {!activeSession && (
                    <select
                      aria-label="Work Mode"
                      value={workMode}
                      onChange={(e) => setWorkMode(e.target.value as 'office' | 'remote' | 'field')}
                      className="min-h-[44px] rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-semibold text-white focus:border-[#FF4D58] focus:outline-none"
                    >
                      <option value="office" className="text-neutral-950">Office</option>
                      <option value="remote" className="text-neutral-950">Remote</option>
                      <option value="field" className="text-neutral-950">Field Visit</option>
                    </select>
                  )}

                  <button
                    type="button"
                    disabled={clockBusy}
                    onClick={handleClockToggle}
                    className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      activeSession
                        ? 'bg-white text-neutral-950 hover:bg-neutral-200'
                        : 'bg-[#E10613] text-white shadow-[0_2px_12px_rgba(225,6,19,0.35)] hover:bg-[#B5000E]'
                    }`}
                  >
                    {activeSession ? <LogOut className="h-4 w-4" /> : <LogIn className="h-4 w-4" />}
                    <span>{clockBusy ? 'Updating...' : activeSession ? 'Log Off Work' : 'Log In Work'}</span>
                  </button>
                </>
              ) : (
                <span className="text-xs font-medium text-white/60">
                  Shift clock disabled by Developer
                </span>
              )}
            </div>
          </div>

          {attendanceLogs.length > 0 && (
            <div className="mt-5 border-t border-white/10 pt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-white/70 tabular-nums">
              {attendanceLogs.slice(0, 3).map((log) => (
                <div key={log.id} className="flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#FF4D58]" />
                  <span className="font-medium text-white">{log.date}</span>
                  <span className="text-white/30">·</span>
                  <span>
                    {new Date(log.loginTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {log.logoffTime
                      ? ` – ${new Date(log.logoffTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : ' – Active'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Elevated 3-Stat Employee Summary */}
        <div className="lg:col-span-5 grid grid-cols-3 gap-3.5">
          <div className="studio-card rounded-2xl p-5 flex flex-col justify-center">
            <span className="text-xs font-medium text-neutral-500">Assigned</span>
            <span className="mt-2 font-display text-3xl font-extrabold tracking-tight text-neutral-950 tabular-nums">
              {tasks.filter((t) => t.status !== TaskStatus.TRASHED).length}
            </span>
          </div>
          <div className="studio-card rounded-2xl p-5 flex flex-col justify-center">
            <span className="text-xs font-medium text-neutral-500">Corrections</span>
            <span className="mt-2 font-display text-3xl font-extrabold tracking-tight text-[#E10613] tabular-nums">
              {tasks.filter((t) => t.status === TaskStatus.CORRECTION_REQUESTED).length}
            </span>
          </div>
          <div className="studio-card rounded-2xl p-5 flex flex-col justify-center">
            <span className="text-xs font-medium text-neutral-500">Approved</span>
            <span className="mt-2 font-display text-3xl font-extrabold tracking-tight text-emerald-700 tabular-nums">
              {tasks.filter((t) => t.status === TaskStatus.APPROVED).length}
            </span>
          </div>
        </div>
      </section>

      {/* Main Split: Daily Tasks (Left 7 cols) + Post-12 PM Progress Report (Right 5 cols) */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
        {/* Daily Tasks & Correction Resubmission Queue */}
        <section className="lg:col-span-7 space-y-5">
          <div className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-bold text-neutral-950">Daily Tasks &amp; Submissions</h2>
              <p className="text-xs text-neutral-500">
                Update progress percentage, attach images or files, and submit finished work or corrections.
              </p>
            </div>

            <div className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-1">
              {(
                [
                  ['all', 'All'],
                  ['active', 'Active'],
                  ['correction', 'Correction'],
                  ['submitted', 'Submitted'],
                  ['approved', 'Approved'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTaskFilter(key)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    taskFilter === key
                      ? 'bg-white text-neutral-950 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <div className="rounded-2xl border border-neutral-200 bg-neutral-50/50 p-10 text-center">
              <p className="text-sm font-medium text-neutral-800">No tasks in this view</p>
              <p className="mt-1 text-xs text-neutral-500">
                Switch filters above or wait for Admin to assign new deliverables.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredTasks.map((task) => {
                const currentPct = draftProgress[task.id] ?? task.progressPercent;
                const duration = calculateTaskDuration(task.assignedAt, task.completedAt || task.submittedAt);
                const isCorrection = task.status === TaskStatus.CORRECTION_REQUESTED;
                const isApproved = task.status === TaskStatus.APPROVED;

                return (
                  <article
                    key={task.id}
                    className={`rounded-2xl border bg-white p-5 transition-colors ${
                      isCorrection ? 'border-[#E10613]' : 'border-neutral-200'
                    }`}
                  >
                    {/* Quiet inline metadata row (zero-pill discipline) */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-neutral-700">{task.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{task.clientOrProject}</span>
                        <span aria-hidden="true">·</span>
                        <span className={task.priority === 'high' ? 'font-semibold text-[#E10613]' : ''}>
                          {task.priority.charAt(0).toUpperCase() + task.priority.slice(1)} priority
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Due {task.dueDate}</span>
                      </div>
                      <span
                        className={`font-semibold ${
                          isCorrection
                            ? 'text-[#E10613]'
                            : isApproved
                              ? 'text-emerald-700'
                              : 'text-neutral-900'
                        }`}
                      >
                        {STATUS_LABELS[task.status]}
                      </span>
                    </div>

                    <h3 className="mt-2 font-display text-base font-bold text-neutral-950">{task.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-neutral-600">{task.description}</p>

                    {/* Automated Status Tracking Steps */}
                    <div className="mt-4 grid grid-cols-4 gap-2 text-[11px]">
                      {[
                        { label: 'Assigned', done: true },
                        { label: 'In Progress', done: task.progressPercent > 0 },
                        {
                          label: isCorrection ? 'Correction' : 'Submitted',
                          done:
                            task.status === TaskStatus.SUBMITTED ||
                            task.status === TaskStatus.CORRECTION_REQUESTED ||
                            task.status === TaskStatus.RESUBMITTED ||
                            task.status === TaskStatus.APPROVED,
                        },
                        { label: 'Approved', done: isApproved },
                      ].map((step) => (
                        <div key={step.label} className="space-y-1">
                          <div
                            className={`h-1.5 w-full rounded-full ${
                              step.done
                                ? isCorrection && step.label === 'Correction'
                                  ? 'bg-[#E10613]'
                                  : 'bg-neutral-900'
                                : 'bg-neutral-200'
                            }`}
                          />
                          <span className={step.done ? 'font-medium text-neutral-900' : 'text-neutral-400'}>
                            {step.label}
                          </span>
                        </div>
                      ))}
                    </div>

                    {task.reviewFeedback && (
                      <div
                        className={`mt-4 rounded-xl border p-3 text-xs ${
                          isCorrection
                            ? 'border-[#E10613]/30 bg-[#FEF2F2] text-[#B5000E]'
                            : 'border-neutral-200 bg-neutral-50 text-neutral-700'
                        }`}
                      >
                        <span className="font-semibold">Admin Review Note: </span>
                        {task.reviewFeedback}
                      </div>
                    )}

                    {/* Progress Percentage Control */}
                    {!isApproved && (
                      <div className="mt-5 space-y-3 border-t border-neutral-100 pt-4">
                        <div className="flex items-center justify-between text-xs">
                          <label htmlFor={`progress-${task.id}`} className="font-semibold text-neutral-800">
                            Daily Work Progress
                          </label>
                          <span className="font-mono font-bold text-[#E10613] tabular-nums">{currentPct}%</span>
                        </div>
                        <input
                          id={`progress-${task.id}`}
                          type="range"
                          min={0}
                          max={100}
                          step={5}
                          value={currentPct}
                          onChange={(e) =>
                            setDraftProgress((prev) => ({ ...prev, [task.id]: Number(e.target.value) }))
                          }
                          className="crimson-slider w-full"
                        />

                        <input
                          type="text"
                          aria-label={`Progress note for ${task.title}`}
                          value={draftNotes[task.id] ?? ''}
                          onChange={(e) =>
                            setDraftNotes((prev) => ({ ...prev, [task.id]: e.target.value }))
                          }
                          placeholder={
                            isCorrection
                              ? 'Describe what you corrected before resubmitting...'
                              : 'Add quick progress update note...'
                          }
                          className="w-full rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-900 focus:border-[#E10613] focus:bg-white focus:outline-none"
                        />

                        {/* Unlimited Multi-File Upload Zone & Actions */}
                        <div className="space-y-3 pt-1">
                          {employeeControls.canUploadAttachments ? (
                            <div
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDragOverTaskId(task.id);
                              }}
                              onDragLeave={() => setDragOverTaskId((cur) => (cur === task.id ? null : cur))}
                              onDrop={(e) => {
                                e.preventDefault();
                                setDragOverTaskId(null);
                                if (uploadingTaskId !== task.id && e.dataTransfer.files?.length) {
                                  handleMultiFileAttach(task.id, e.dataTransfer.files);
                                }
                              }}
                              className={`rounded-xl border border-dashed p-3 transition-colors ${
                                dragOverTaskId === task.id
                                  ? 'border-[#E10613] bg-[#FEF2F2]/60'
                                  : 'border-neutral-300 bg-neutral-50/70'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-neutral-900">
                                    Upload Multiple Files (No Count or Size Limit)
                                  </p>
                                  <p className="text-[11px] text-neutral-500">
                                    Images, ZIP, PDF, DOC/DOCX, Excel, Video &amp; all formats ·{' '}
                                    {driveConnected ? 'Google Drive Path:' : 'Queued for Drive Path:'}{' '}
                                    <span className="font-mono text-neutral-700">
                                      {resolveEmployeeDateProjectPath(currentUser.name, task.clientOrProject, task.title).fullPath}
                                    </span>
                                  </p>
                                  {!driveConnected && (
                                    <p className="mt-0.5 text-[11px] font-medium text-amber-800">
                                      Not signed in to Google Drive yet — files save locally first and automatically move to Drive after you sign in above.
                                    </p>
                                  )}
                                </div>
                                <label className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:border-[#E10613] hover:text-[#E10613] transition-colors">
                                  <Upload className="h-3.5 w-3.5" />
                                  <span>
                                    {uploadingTaskId === task.id ? 'Uploading...' : 'Select Files'}
                                  </span>
                                  <input
                                    type="file"
                                    multiple
                                    aria-label={`Upload files for ${task.title}`}
                                    className="sr-only"
                                    disabled={uploadingTaskId === task.id}
                                    onChange={(e) => {
                                      handleMultiFileAttach(task.id, e.target.files);
                                      e.target.value = '';
                                    }}
                                  />
                                </label>
                              </div>

                              {uploadProgress && uploadProgress.taskId === task.id && (
                                <div className="mt-2.5 space-y-1">
                                  <div className="flex items-center justify-between text-[11px] text-neutral-700">
                                    <span className="truncate font-medium">
                                      Uploading {uploadProgress.currentFileIndex}/{uploadProgress.totalFiles}:{' '}
                                      {uploadProgress.currentFileName}
                                    </span>
                                    <span className="font-mono font-bold text-[#E10613] tabular-nums">
                                      {uploadProgress.percent}%
                                    </span>
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-200">
                                    <div
                                      className="h-full rounded-full bg-[#E10613] transition-all"
                                      style={{ width: `${uploadProgress.percent}%` }}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-neutral-400">File uploads disabled by Developer</span>
                          )}

                          {employeeControls.canUpdateTaskProgress ? (
                            <div className="flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={busyTaskId === task.id}
                                onClick={() => handleUpdateTaskProgress(task, false)}
                                className="min-h-[40px] rounded-lg border border-neutral-300 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 transition-colors whitespace-nowrap cursor-pointer"
                              >
                                Save {currentPct}%
                              </button>
                              <button
                                type="button"
                                disabled={busyTaskId === task.id}
                                onClick={() => handleUpdateTaskProgress(task, true)}
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#E10613] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] transition-colors whitespace-nowrap cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>{isCorrection ? 'Resubmit Correction' : 'Mark Complete & Submit'}</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-neutral-400">Task updates disabled by Developer</span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Attached Files & Deliverables (In-App Viewer — Never Opens New Tab) */}
                    {task.attachments.length > 0 && (
                      <div className="mt-4 border-t border-neutral-100 pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[11px] font-semibold text-neutral-600">
                            Uploaded Deliverables ({task.attachments.length})
                          </p>
                          <span className="text-[11px] text-neutral-400">Click any file to view inside app</span>
                        </div>
                        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          {task.attachments.map((att, idx) => {
                            const kind = classifyDocumentViewerKind(att.fileName, att.mimeType);
                            return (
                              <div
                                key={att.id}
                                className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50/80 px-3 py-2 hover:border-[#E10613]/60 transition-colors"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    setViewerState({
                                      attachments: task.attachments,
                                      initialIndex: idx,
                                      taskTitle: task.title,
                                    })
                                  }
                                  className="flex flex-1 items-center gap-2.5 text-left min-w-0 cursor-pointer"
                                >
                                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 bg-white text-[#E10613]">
                                    {kind === 'image' ? (
                                      <ImageIcon className="h-4 w-4" />
                                    ) : kind === 'zip' ? (
                                      <Archive className="h-4 w-4" />
                                    ) : kind === 'spreadsheet' ? (
                                      <FileSpreadsheet className="h-4 w-4" />
                                    ) : kind === 'pdf' || kind === 'docx' ? (
                                      <FileText className="h-4 w-4" />
                                    ) : (
                                      <Paperclip className="h-4 w-4" />
                                    )}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-xs font-semibold text-neutral-900">
                                      {att.fileName}
                                    </p>
                                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-neutral-500 tabular-nums">
                                      <span className="font-mono font-semibold text-[#E10613]">
                                        {getFileTypeBadge(att.fileName, att.mimeType)}
                                      </span>
                                      <span>·</span>
                                      <span>{formatFileSize(att.sizeBytes)}</span>
                                      {(att.driveParentPath || att.driveProjectFolder || att.driveDateFolder) && (
                                        <>
                                          <span>·</span>
                                          <span className="inline-flex items-center gap-0.5 font-mono">
                                            <FolderOpen className="h-2.5 w-2.5" />
                                            {att.driveParentPath || att.driveProjectFolder || att.driveDateFolder}
                                          </span>
                                        </>
                                      )}
                                      {att.storageProvider === 'google_drive' ? (
                                        <>
                                          <span>·</span>
                                          <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                                            <HardDrive className="h-2.5 w-2.5" />
                                            Google Drive
                                          </span>
                                        </>
                                      ) : (
                                        <>
                                          <span>·</span>
                                          <span className="inline-flex items-center gap-0.5 font-semibold text-amber-700">
                                            <HardDrive className="h-2.5 w-2.5" />
                                            Local · Queued for Drive
                                          </span>
                                        </>
                                      )}
                                    </p>
                                  </div>
                                </button>
                                <div className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setViewerState({
                                        attachments: task.attachments,
                                        initialIndex: idx,
                                        taskTitle: task.title,
                                      })
                                    }
                                    aria-label={`View ${att.fileName}`}
                                    className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-800 hover:border-[#E10613] hover:text-[#E10613] cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>View</span>
                                  </button>
                                  {!isApproved && (
                                    <button
                                      type="button"
                                      onClick={() => setPendingDeleteAtt({ taskId: task.id, attachment: att })}
                                      aria-label={`Remove ${att.fileName}`}
                                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-200 bg-white text-neutral-500 hover:border-[#E10613] hover:text-[#E10613] cursor-pointer"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="mt-3 flex items-center justify-between text-[11px] text-neutral-400 tabular-nums">
                      <span>Elapsed: {duration.formatted}</span>
                      <span>Assigned by {task.assignedByName}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Right Column: Post-12:00 PM Daily Progress Report Form + History */}
        <aside className="lg:col-span-5 space-y-6">
          <section className="rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className={`text-xs font-semibold ${noonAlertStatus.hasSubmittedToday ? 'text-emerald-700' : 'text-[#E10613]'}`}>
                  {noonAlertStatus.hasSubmittedToday
                    ? "Today's 12:00 PM progress report submitted"
                    : noonWindow.label}
                </p>
                <h2 className="mt-1 font-display text-lg font-bold text-neutral-950">
                  Daily Progress Report (12:00 PM+)
                </h2>
                <p className="mt-1 text-xs text-neutral-600">
                  Submit your daily brief text description, updated status, progress %, and additional notes for management.
                </p>
              </div>
              <FileText className="h-5 w-5 shrink-0 text-neutral-400" />
            </div>

            {employeeControls.canSubmitDailyReports ? (
              <form onSubmit={handleDailyReportSubmit} className="mt-5 space-y-4">
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={aiReportBusy}
                    onClick={handleDraftReportWithAi}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E10613]/30 bg-[#FEF2F2]/70 px-3 py-1.5 text-xs font-semibold text-[#E10613] hover:bg-[#E10613] hover:text-white disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>{aiReportBusy ? 'Drafting...' : 'Draft with Prosmack AI'}</span>
                  </button>
                </div>
                <div>
                  <label htmlFor="daily-status" className="block text-xs font-semibold text-neutral-800">
                    Updated Work Status
                  </label>
                  <input
                    id="daily-status"
                    type="text"
                    required
                    value={reportStatus}
                    onChange={(e) => setReportStatus(e.target.value)}
                    placeholder="Completed client deck & uploaded final mockups"
                    className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:outline-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="daily-progress-pct" className="font-semibold text-neutral-800">
                      Overall Daily Progress
                    </label>
                    <span className="font-mono font-bold text-[#E10613] tabular-nums">{reportProgress}%</span>
                  </div>
                  <input
                    id="daily-progress-pct"
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={reportProgress}
                    onChange={(e) => setReportProgress(Number(e.target.value))}
                    className="crimson-slider mt-2 w-full"
                  />
                </div>

                <div>
                  <label htmlFor="daily-brief" className="block text-xs font-semibold text-neutral-800">
                    Brief Progress Description
                  </label>
                  <textarea
                    id="daily-brief"
                    rows={3}
                    required
                    value={reportBrief}
                    onChange={(e) => setReportBrief(e.target.value)}
                    placeholder="Summarize key milestones completed since morning and current status..."
                    className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 focus:border-[#E10613] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="daily-notes" className="block text-xs font-semibold text-neutral-800">
                    Additional Notes (Optional)
                  </label>
                  <textarea
                    id="daily-notes"
                    rows={2}
                    value={reportAdditionalNotes}
                    onChange={(e) => setReportAdditionalNotes(e.target.value)}
                    placeholder="Blockers, client dependencies, or tomorrow's priority notes..."
                    className="mt-1.5 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-950 focus:border-[#E10613] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingReport}
                  className="inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#E10613] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#B5000E] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                  <span>{submittingReport ? 'Submitting Report...' : 'Submit Daily Progress Report'}</span>
                </button>
              </form>
            ) : (
              <p className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-xs text-neutral-500">
                Daily progress report submission is currently disabled by the Developer Master Controller.
              </p>
            )}
          </section>

          {/* Past Daily Reports */}
          <section className="rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
            <h3 className="font-display text-sm font-bold text-neutral-950">Your Submitted Daily Reports</h3>
            {dailyReports.length === 0 ? (
              <p className="mt-3 text-xs text-neutral-500">No daily reports submitted yet.</p>
            ) : (
              <div className="mt-4 divide-y divide-neutral-100">
                {dailyReports.slice(0, 5).map((rep) => (
                  <div key={rep.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-neutral-900">{rep.updatedStatus}</span>
                      <span className="font-mono font-bold text-[#E10613] tabular-nums">
                        {rep.overallProgressPercent}%
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-neutral-600">{rep.briefDescription}</p>
                    {rep.additionalNotes && (
                      <p className="mt-1 text-[11px] text-neutral-500">Note: {rep.additionalNotes}</p>
                    )}
                    <p className="mt-1 text-[11px] text-neutral-400 tabular-nums">
                      {rep.date} · {new Date(rep.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>
        </div>
      )}

      {/* In-App Document Viewer Modal */}
      {viewerState && (
        <DocumentViewerModal
          attachments={viewerState.attachments}
          initialIndex={viewerState.initialIndex}
          taskTitle={viewerState.taskTitle}
          onClose={() => setViewerState(null)}
          onToast={onToast}
        />
      )}

      {/* Explicit Confirmation Modal for Deleting an Attachment */}
      {pendingDeleteAtt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm file removal"
        >
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-neutral-950">Remove Uploaded File?</h3>
            <p className="text-xs leading-relaxed text-neutral-600">
              This will permanently remove{' '}
              <span className="font-semibold text-neutral-950">"{pendingDeleteAtt.attachment.fileName}"</span>{' '}
              {pendingDeleteAtt.attachment.storageProvider === 'google_drive'
                ? 'from Google Drive and this task.'
                : 'from this task.'}
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleteAttBusy}
                onClick={() => setPendingDeleteAtt(null)}
                className="min-h-[36px] rounded-lg border border-neutral-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-700 hover:text-neutral-950 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteAttBusy}
                onClick={handleConfirmDeleteAttachment}
                className="min-h-[36px] rounded-lg bg-[#E10613] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#B5000E] disabled:opacity-60 cursor-pointer"
              >
                {deleteAttBusy ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
