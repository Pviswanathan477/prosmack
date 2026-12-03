import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Archive,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AttendanceCalendarReport } from './AttendanceCalendarReport';
import { DocumentViewerModal } from './DocumentViewerModal';
import { GoogleDriveBar } from './GoogleDriveBar';
import { WorkSchedulePanel } from './WorkSchedulePanel';
import { apiRequest, downloadAuthenticatedReport } from '../lib/api';
import {
  deleteDriveFile,
  ensureEmployeeDriveFolder,
  getDriveAccessToken,
} from '../lib/googleDrive';
import {
  AdminControlSettings,
  AttendanceLog,
  AuditLogEntry,
  DailyProgressReport,
  EmployeeControlSettings,
  MonthlyAnalyticsSummary,
  ReviewDecision,
  RoleControls,
  TaskAttachment,
  TaskItem,
  TaskStatus,
  UserAccount,
  UserRole,
  WorkScheduleBlock,
} from '../types';
import { calculateTaskDuration } from '../utils/crmLogic';
import {
  classifyDocumentViewerKind,
  formatFileSize,
  getFileTypeBadge,
} from '../utils/driveHelpers';
import {
  ASSIGN_AI_AUTO_SPLIT_VALUE,
  ASSIGN_EVERYONE_VALUE,
  ProjectSplitPlan,
  ProjectSplitSubtask,
} from '../utils/projectSplit';
import {
  canAssignProjectToEmployee,
  EmployeeProjectLoad,
  getEmployeeProjectLoad,
  getIdleEmployees,
  MAX_ACTIVE_PROJECTS_PER_EMPLOYEE,
} from '../utils/workloadRules';

interface AdminCrmPanelProps {
  currentUser: UserAccount;
  users: UserAccount[];
  tasks: TaskItem[];
  workSchedules: WorkScheduleBlock[];
  attendanceLogs: AttendanceLog[];
  dailyReports: DailyProgressReport[];
  analytics: MonthlyAnalyticsSummary | null;
  auditLogs: AuditLogEntry[];
  devStats: Record<string, number> | null;
  roleControls: RoleControls;
  onControlsChange: (next: RoleControls) => void;
  onRefresh: () => Promise<void>;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

type AdminSubTab = 'tasks' | 'schedule' | 'attendance' | 'analytics' | 'reports' | 'team' | 'master';

const STATUS_TEXT: Record<TaskStatus, string> = {
  [TaskStatus.ASSIGNED]: 'Assigned',
  [TaskStatus.IN_PROGRESS]: 'In Progress',
  [TaskStatus.SUBMITTED]: 'Pending Review',
  [TaskStatus.CORRECTION_REQUESTED]: 'Correction Sent',
  [TaskStatus.RESUBMITTED]: 'Resubmitted',
  [TaskStatus.APPROVED]: 'Approved',
  [TaskStatus.TRASHED]: 'Trash',
};

export const AdminCrmPanel: React.FC<AdminCrmPanelProps> = ({
  currentUser,
  users,
  tasks: tasksFromServer,
  workSchedules,
  attendanceLogs,
  dailyReports,
  analytics,
  auditLogs,
  devStats,
  roleControls,
  onControlsChange,
  onRefresh,
  onToast,
}) => {
  const isDeveloper = currentUser.role === UserRole.DEVELOPER;
  const [subTab, setSubTab] = useState<AdminSubTab>(isDeveloper ? 'team' : 'tasks');
  const [controlBusyKey, setControlBusyKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  // Review results returned by the server are applied immediately so the
  // project leaves "Active Projects" right away, even before the refresh lands.
  const [reviewedTaskPatches, setReviewedTaskPatches] = useState<Record<string, TaskItem>>({});
  const tasks = useMemo(
    () => tasksFromServer.map((t) => reviewedTaskPatches[t.id] || t),
    [tasksFromServer, reviewedTaskPatches]
  );
  useEffect(() => {
    // Drop local patches once the server data reflects the same status.
    setReviewedTaskPatches((prev) => {
      const ids = Object.keys(prev);
      if (ids.length === 0) return prev;
      let changed = false;
      const next: Record<string, TaskItem> = {};
      for (const id of ids) {
        const fromServer = tasksFromServer.find((t) => t.id === id);
        if (!fromServer || fromServer.status === prev[id].status) {
          changed = true;
          continue;
        }
        next[id] = prev[id];
      }
      return changed ? next : prev;
    });
  }, [tasksFromServer]);
  const [showAssignForm, setShowAssignForm] = useState(false);

  // Assign task state
  const employees = useMemo(() => users.filter((u) => u.role === UserRole.EMPLOYEE), [users]);
  const activeEmployees = useMemo(() => employees.filter((u) => u.active !== false), [employees]);
  const [newTitle, setNewTitle] = useState('');
  const [newClient, setNewClient] = useState('');
  const [newAssigneeId, setNewAssigneeId] = useState('');
  const [newPriority, setNewPriority] = useState<'high' | 'medium' | 'low'>('high');
  const [newDueDate, setNewDueDate] = useState(() => new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10));
  const [newDesc, setNewDesc] = useState('');
  const [assignBusy, setAssignBusy] = useState(false);
  const [aiBriefBusy, setAiBriefBusy] = useState(false);
  const [aiSplitBusy, setAiSplitBusy] = useState(false);
  const [aiSplitPlan, setAiSplitPlan] = useState<ProjectSplitPlan | null>(null);
  const [batchAssignBusy, setBatchAssignBusy] = useState(false);

  const employeeLoads = useMemo(() => {
    const map: Record<string, EmployeeProjectLoad> = {};
    for (const emp of activeEmployees) {
      map[emp.id] = getEmployeeProjectLoad(emp.id, tasks);
    }
    return map;
  }, [activeEmployees, tasks]);

  const idleEmployees = useMemo(() => getIdleEmployees(users, tasks), [users, tasks]);

  const effectiveAssigneeId = useMemo(() => {
    if (
      newAssigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE ||
      newAssigneeId === ASSIGN_EVERYONE_VALUE ||
      activeEmployees.some((e) => e.id === newAssigneeId)
    ) {
      return newAssigneeId;
    }
    const availableEmp = activeEmployees.find(
      (e) => (employeeLoads[e.id]?.activeProjectCount ?? 0) < MAX_ACTIVE_PROJECTS_PER_EMPLOYEE
    );
    return availableEmp?.id || activeEmployees[0]?.id || ASSIGN_AI_AUTO_SPLIT_VALUE;
  }, [newAssigneeId, activeEmployees, employeeLoads]);

  const selectedIndividualCapacity = useMemo(() => {
    if (
      effectiveAssigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE ||
      effectiveAssigneeId === ASSIGN_EVERYONE_VALUE
    ) {
      return null;
    }
    const emp = activeEmployees.find((e) => e.id === effectiveAssigneeId);
    if (!emp) return null;
    return canAssignProjectToEmployee({
      userId: emp.id,
      userName: emp.name,
      clientOrProject: newClient.trim() || 'Prosmack Client',
      taskTitle: newTitle.trim() || 'New Project',
      tasks,
    });
  }, [effectiveAssigneeId, activeEmployees, newClient, newTitle, tasks]);

  // Review & project delete state
  const [reviewFeedback, setReviewFeedback] = useState<Record<string, string>>({});
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const [deleteTaskBusyId, setDeleteTaskBusyId] = useState<string | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [emptyTrashBusy, setEmptyTrashBusy] = useState(false);

  // Master Controller / Team user management state
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');
  const [uName, setUName] = useState('');
  const [uLoginId, setULoginId] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uDept, setUDept] = useState('Operations');
  const [uDesig, setUDesig] = useState('Team Member');
  const [uRole, setURole] = useState<UserRole>(isDeveloper ? UserRole.ADMIN : UserRole.EMPLOYEE);
  const [userBusy, setUserBusy] = useState(false);

  // Inline Edit & Password Reset state
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editLoginId, setEditLoginId] = useState('');
  const [editRole, setEditRole] = useState<UserRole>(UserRole.EMPLOYEE);
  const [editDept, setEditDept] = useState('');
  const [editDesig, setEditDesig] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editBusy, setEditBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<string | null>(null);

  // In-App Document Viewer & Confirmed Attachment Delete Modal state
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

  const filteredUsers = useMemo(() => {
    if (roleFilter === 'all') return users;
    return users.filter((u) => u.role === roleFilter);
  }, [users, roleFilter]);

  const trashedCount = useMemo(
    () => tasks.filter((t) => t.status === TaskStatus.TRASHED).length,
    [tasks]
  );
  const approvedCount = useMemo(
    () => tasks.filter((t) => t.status === TaskStatus.APPROVED).length,
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter === 'all') return t.status !== TaskStatus.TRASHED && t.status !== TaskStatus.APPROVED;
      if (statusFilter === 'pending') return t.status === TaskStatus.SUBMITTED || t.status === TaskStatus.RESUBMITTED;
      return t.status === statusFilter;
    });
  }, [tasks, statusFilter]);

  const resetAssignForm = () => {
    setNewTitle('');
    setNewClient('');
    setNewDesc('');
    setAiSplitPlan(null);
    setShowAssignForm(false);
  };

  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const assigneeId = effectiveAssigneeId;
    if (!newTitle.trim() || !assigneeId || !newDueDate) {
      onToast('Please complete project/task title, assignee, and due date.', 'error');
      return;
    }
    if (activeEmployees.length === 0) {
      onToast('Add at least one active employee in the Team tab before assigning tasks.', 'error');
      return;
    }

    setAssignBusy(true);
    try {
      if (assigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE) {
        const res = await apiRequest<{
          plan: ProjectSplitPlan;
          createdTasks: TaskItem[];
          assignedCount: number;
          scheduledBlocksCount?: number;
        }>('/api/ai/project-split', {
          method: 'POST',
          body: JSON.stringify({
            title: newTitle.trim(),
            clientOrProject: newClient.trim() || 'Prosmack Client',
            description: newDesc.trim(),
            priority: newPriority,
            dueDate: newDueDate,
            autoAssign: true,
            autoSchedule: true,
          }),
        });

        if (res.assignedCount > 0) {
          const schedNote =
            res.scheduledBlocksCount && res.scheduledBlocksCount > 0
              ? ` and auto-fixed ${res.scheduledBlocksCount} schedule block${res.scheduledBlocksCount === 1 ? '' : 's'}`
              : '';
          const gapNote =
            res.plan.unfilledRoles.length > 0
              ? ` (${res.plan.unfilledRoles.length} required role gap${res.plan.unfilledRoles.length === 1 ? '' : 's'} not on roster)`
              : '';
          if (res.plan.unfilledRoles.length > 0) {
            setAiSplitPlan({ ...res.plan, subtasks: [] });
          } else {
            resetAssignForm();
          }
          await onRefresh();
          onToast(
            `Prosmack AI split the project, assigned ${res.assignedCount} role-based task${res.assignedCount === 1 ? '' : 's'}${schedNote}${gapNote}.`
          );
        } else {
          setAiSplitPlan(res.plan);
          onToast(
            'Prosmack AI analyzed the project, but none of the required specialist roles matched your active roster.',
            'error'
          );
        }
        return;
      }

      const res = await apiRequest<{
        task?: TaskItem;
        assignedCount?: number;
        assignedToEveryone?: boolean;
        skippedEmployees?: Array<{ id: string; name: string }>;
      }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          clientOrProject: newClient.trim() || 'Prosmack Client',
          assignedToId: assigneeId,
          priority: newPriority,
          dueDate: newDueDate,
          description: newDesc.trim(),
        }),
      });

      resetAssignForm();
      await onRefresh();
      if (res.assignedToEveryone) {
        const count = res.assignedCount || 0;
        const skipped = res.skippedEmployees || [];
        const skippedNote =
          skipped.length > 0
            ? ` (${skipped.length} skipped at ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE}-project limit: ${skipped.map((s) => s.name).join(', ')})`
            : '';
        onToast(
          `Task assigned to ${count} eligible employee${count === 1 ? '' : 's'}${skippedNote}.`
        );
      } else {
        onToast('Task assigned and employee notified in real time.');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to assign task.', 'error');
    } finally {
      setAssignBusy(false);
    }
  };

  const handleAnalyzeProjectSplit = async () => {
    if (!newTitle.trim()) {
      onToast('Enter a project title first so Prosmack AI can analyze and split it by role.', 'error');
      return;
    }
    if (activeEmployees.length === 0) {
      onToast('Add at least one active employee with a role/designation in Team first.', 'error');
      return;
    }
    setAiSplitBusy(true);
    try {
      const res = await apiRequest<{ plan: ProjectSplitPlan }>('/api/ai/project-split', {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          clientOrProject: newClient.trim() || 'Prosmack Client',
          description: newDesc.trim(),
          priority: newPriority,
          dueDate: newDueDate,
          autoAssign: false,
        }),
      });
      setAiSplitPlan(res.plan);
      onToast(
        `Prosmack AI identified ${res.plan.requiredRoles.length} needed role${res.plan.requiredRoles.length === 1 ? '' : 's'} and prepared ${res.plan.subtasks.length} split deliverable${res.plan.subtasks.length === 1 ? '' : 's'}.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Prosmack AI project analysis failed.', 'error');
    } finally {
      setAiSplitBusy(false);
    }
  };

  const updateSplitSubtask = (
    subtaskId: string,
    patch: Partial<Pick<ProjectSplitSubtask, 'title' | 'description' | 'assignedToId' | 'priority' | 'dueDate'>>
  ) => {
    setAiSplitPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        subtasks: prev.subtasks.map((sub) => {
          if (sub.id !== subtaskId) return sub;
          if (patch.assignedToId) {
            const emp = activeEmployees.find((e) => e.id === patch.assignedToId);
            return {
              ...sub,
              ...patch,
              assignedToName: emp?.name || sub.assignedToName,
              assignedToDesignation: emp?.designation || sub.assignedToDesignation,
              assignedToDepartment: emp?.department || sub.assignedToDepartment,
            };
          }
          return { ...sub, ...patch };
        }),
      };
    });
  };

  const removeSplitSubtask = (subtaskId: string) => {
    setAiSplitPlan((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        subtasks: prev.subtasks.filter((s) => s.id !== subtaskId),
      };
    });
  };

  const handleConfirmSplitTasks = async () => {
    if (!aiSplitPlan || aiSplitPlan.subtasks.length === 0) {
      onToast('No split deliverables ready to assign.', 'error');
      return;
    }
    setBatchAssignBusy(true);
    try {
      const res = await apiRequest<{ assignedCount: number }>('/api/tasks/batch', {
        method: 'POST',
        body: JSON.stringify({
          clientOrProject: newClient.trim() || newTitle.trim() || 'Prosmack Client',
          sourceProjectTitle: newTitle.trim(),
          tasks: aiSplitPlan.subtasks.map((sub) => ({
            title: sub.title,
            description: `${sub.description}${sub.requiredRole ? `\n\n[Role: ${sub.requiredRole}]` : ''}`,
            assignedToId: sub.assignedToId,
            priority: sub.priority,
            dueDate: sub.dueDate,
            requiredRole: sub.requiredRole,
          })),
        }),
      });
      resetAssignForm();
      await onRefresh();
      onToast(
        `Assigned ${res.assignedCount} AI role-split deliverable${res.assignedCount === 1 ? '' : 's'} and notified employees.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not assign split deliverables.', 'error');
    } finally {
      setBatchAssignBusy(false);
    }
  };

  const handleDraftBriefWithAi = async () => {
    if (!newTitle.trim()) {
      onToast('Enter a task title first so Prosmack AI can draft the deliverable brief.', 'error');
      return;
    }
    setAiBriefBusy(true);
    try {
      const res = await apiRequest<{
        suggestion: { description?: string; suggestedPriority?: 'high' | 'medium' | 'low' };
      }>('/api/ai/task-assist', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'task_brief',
          title: newTitle.trim(),
          client: newClient.trim(),
        }),
      });
      if (res.suggestion?.description) setNewDesc(res.suggestion.description);
      if (res.suggestion?.suggestedPriority) setNewPriority(res.suggestion.suggestedPriority);
      onToast('Deliverable brief drafted by Prosmack AI.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Prosmack AI brief assist failed.', 'error');
    } finally {
      setAiBriefBusy(false);
    }
  };

  const handleReviewDecision = async (taskId: string, decision: ReviewDecision) => {
    const feedback = (reviewFeedback[taskId] || '').trim();
    if (decision === ReviewDecision.CORRECTION && !feedback) {
      onToast('Enter a brief correction note before sending back for correction.', 'error');
      return;
    }
    setReviewBusyId(taskId);
    try {
      const result = await apiRequest<{ task?: TaskItem }>(`/api/tasks/${taskId}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, feedback }),
      });
      if (result?.task && result.task.id === taskId) {
        setReviewedTaskPatches((prev) => ({ ...prev, [taskId]: result.task as TaskItem }));
      }
      setReviewFeedback((prev) => ({ ...prev, [taskId]: '' }));
      await onRefresh();
      onToast(
        decision === ReviewDecision.APPROVED
          ? 'Project marked as Approved.'
          : decision === ReviewDecision.CORRECTION
            ? 'Correction requested and employee notified.'
            : 'Project moved to Trash.'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Review update failed.', 'error');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleDeleteTask = async (task: TaskItem) => {
    setDeleteTaskBusyId(task.id);
    try {
      await apiRequest(`/api/tasks/${task.id}`, { method: 'DELETE' });
      setConfirmDeleteTaskId(null);
      await onRefresh();
      onToast(`Project "${task.title}" permanently deleted.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to delete project.', 'error');
    } finally {
      setDeleteTaskBusyId(null);
    }
  };

  const handleEmptyTrash = async () => {
    setEmptyTrashBusy(true);
    try {
      const res = await apiRequest<{ deletedCount: number }>('/api/tasks/trash/empty', { method: 'DELETE' });
      setConfirmEmptyTrash(false);
      await onRefresh();
      onToast(`Removed ${res.deletedCount} trashed project(s) permanently.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove trashed projects.', 'error');
    } finally {
      setEmptyTrashBusy(false);
    }
  };

  const handleExport = async (format: 'csv' | 'json') => {
    try {
      await downloadAuthenticatedReport(format);
      onToast(`Exported Prosmack CRM report (${format.toUpperCase()}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Report export failed.', 'error');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uName.trim() || uLoginId.trim().length < 3 || /\s/.test(uLoginId.trim()) || uPassword.trim().length < 4) {
      onToast('Name, Login ID (no spaces, min 3 chars), and password (min 4 chars) are required.', 'error');
      return;
    }
    setUserBusy(true);
    try {
      const targetRole = isDeveloper ? uRole : UserRole.EMPLOYEE;
      let driveFolderPayload: {
        driveFolderId?: string;
        driveFolderName?: string;
        driveFolderUrl?: string;
      } = {};

      if (targetRole === UserRole.EMPLOYEE && getDriveAccessToken()) {
        try {
          const createdFolder = await ensureEmployeeDriveFolder(uName.trim());
          driveFolderPayload = {
            driveFolderId: createdFolder.id,
            driveFolderName: createdFolder.name,
            driveFolderUrl: createdFolder.url,
          };
        } catch {
          // Non-blocking: employee folder will also be created automatically on first file upload
        }
      }

      await apiRequest('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          name: uName.trim(),
          loginId: uLoginId.trim().toLowerCase(),
          password: uPassword.trim(),
          department: uDept.trim(),
          designation: uDesig.trim(),
          role: targetRole,
          ...driveFolderPayload,
        }),
      });
      setUName('');
      setULoginId('');
      setUPassword('');
      await onRefresh();
      onToast(
        driveFolderPayload.driveFolderName
          ? `${targetRole.toUpperCase()} account & Google Drive folder "${driveFolderPayload.driveFolderName}" created.`
          : `${targetRole.toUpperCase()} account created.`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not create user.', 'error');
    } finally {
      setUserBusy(false);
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
      onToast(err instanceof Error ? err.message : 'Could not remove attachment.', 'error');
    } finally {
      setDeleteAttBusy(false);
    }
  };

  const startEditUser = (u: UserAccount) => {
    setEditingUserId(u.id);
    setEditName(u.name);
    setEditLoginId(u.email);
    setEditRole(u.role);
    setEditDept(u.department);
    setEditDesig(u.designation);
    setEditPassword('');
    setConfirmDeleteId(null);
  };

  const handleSaveEditUser = async (e: React.FormEvent, userId: string) => {
    e.preventDefault();
    if (editPassword.trim().length > 0 && editPassword.trim().length < 4) {
      onToast('New password must be at least 4 characters.', 'error');
      return;
    }
    setEditBusy(true);
    try {
      const payload: Record<string, unknown> = {
        department: editDept.trim(),
        designation: editDesig.trim(),
      };
      if (isDeveloper) {
        payload.name = editName.trim();
        payload.loginId = editLoginId.trim().toLowerCase();
        payload.role = editRole;
      }
      if (editPassword.trim()) {
        payload.password = editPassword.trim();
      }
      await apiRequest(`/api/users/${userId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const hasPasswordUpdate = Boolean(editPassword.trim());
      setEditingUserId(null);
      setEditPassword('');
      await onRefresh();
      onToast(hasPasswordUpdate ? 'Account updated and password saved.' : 'Account details updated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save changes.', 'error');
    } finally {
      setEditBusy(false);
    }
  };

  const handleToggleActive = async (user: UserAccount) => {
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !user.active }),
      });
      await onRefresh();
      onToast(`${user.name} is now ${!user.active ? 'active' : 'suspended'}.`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update account.', 'error');
    }
  };

  const handleDeleteUser = async (user: UserAccount) => {
    setDeleteBusyId(user.id);
    try {
      await apiRequest(`/api/users/${user.id}`, {
        method: 'DELETE',
      });
      setConfirmDeleteId(null);
      if (editingUserId === user.id) setEditingUserId(null);
      await onRefresh();
      onToast(`Removed ${user.name} (${user.email}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to remove account.', 'error');
    } finally {
      setDeleteBusyId(null);
    }
  };

  const handleToggleAdminControl = async (key: keyof AdminControlSettings) => {
    const nextVal = !roleControls.admin[key];
    setControlBusyKey(`admin.${key}`);
    try {
      const res = await apiRequest<{ roleControls: RoleControls }>('/api/controls', {
        method: 'PATCH',
        body: JSON.stringify({ admin: { [key]: nextVal } }),
      });
      onControlsChange(res.roleControls);
      await onRefresh();
      onToast(`Admin control updated (${nextVal ? 'Enabled' : 'Disabled'}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update admin control.', 'error');
    } finally {
      setControlBusyKey(null);
    }
  };

  const handleToggleEmployeeControl = async (key: keyof EmployeeControlSettings) => {
    const nextVal = !roleControls.employee[key];
    setControlBusyKey(`employee.${key}`);
    try {
      const res = await apiRequest<{ roleControls: RoleControls }>('/api/controls', {
        method: 'PATCH',
        body: JSON.stringify({ employee: { [key]: nextVal } }),
      });
      onControlsChange(res.roleControls);
      await onRefresh();
      onToast(`Employee control updated (${nextVal ? 'Enabled' : 'Disabled'}).`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to update employee control.', 'error');
    } finally {
      setControlBusyKey(null);
    }
  };

  const canAssign = isDeveloper || roleControls.admin.canAssignTasks;
  const canReview = isDeveloper || roleControls.admin.canReviewProjects;
  const canDelete = isDeveloper || roleControls.admin.canDeleteProjects;
  const canExport = isDeveloper || roleControls.admin.canExportReports;
  const canManageTeam = isDeveloper || roleControls.admin.canManageEmployees;

  const navTabs: Array<[AdminSubTab, string]> = isDeveloper
    ? [
        ['team', 'Master Controller'],
        ['tasks', 'Tasks & Review'],
        ['schedule', 'Work Schedule'],
        ['attendance', 'Attendance Calendar'],
        ['analytics', 'Monthly Analytics'],
        ['reports', '12 PM Reports & Shifts'],
        ['master', 'System Audit'],
      ]
    : [
        ['tasks', 'Tasks & Review'],
        ['schedule', 'Work Schedule'],
        ['attendance', 'Attendance Calendar'],
        ['analytics', 'Monthly Analytics'],
        ['reports', '12 PM Reports & Shifts'],
        ...(canManageTeam ? [['team', 'Employee Accounts'] as [AdminSubTab, string]] : []),
      ];

  const effectiveSubTab: AdminSubTab = subTab === 'team' && !canManageTeam ? 'tasks' : subTab;

  return (
    <div className="space-y-6 animate-fade-in-up">
      {/* Executive Workspace Header */}
      <section className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-semibold text-[#E10613]">
            {isDeveloper ? 'Prosmack Master Controller' : 'Prosmack Admin Operations'}
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950">
            {isDeveloper ? 'Workspace Governance & CRM' : 'Operations & Team Review'}
          </h1>
          <p className="mt-1 text-sm text-neutral-500">
            Manage team deliverables, daily shift calendars, Google Drive files, and role permissions in one place.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canExport && (
            <>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-neutral-900 hover:text-neutral-950 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => handleExport('json')}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-neutral-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-neutral-700 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-neutral-900 hover:text-neutral-950 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export JSON</span>
              </button>
            </>
          )}
          {canAssign && (
            <button
              type="button"
              onClick={() => {
                setSubTab('tasks');
                setShowAssignForm((v) => !v);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#E10613] px-4 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(225,6,19,0.22)] hover:bg-[#B5000E] transition-colors whitespace-nowrap cursor-pointer"
            >
              {showAssignForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              <span>{showAssignForm ? 'Close Form' : 'Assign Task'}</span>
            </button>
          )}
        </div>
      </section>

      <GoogleDriveBar onToast={onToast} />

      {/* Sleek Segmented Sub-Navigation Rail */}
      <div className="flex items-center gap-1 overflow-x-auto rounded-2xl border border-neutral-200/80 bg-white p-1.5 shadow-[0_1px_2px_rgba(10,10,14,0.03)]">
        {navTabs.map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => setSubTab(tabId)}
            className={`min-h-[38px] shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
              effectiveSubTab === tabId
                ? 'bg-neutral-950 text-white shadow-xs'
                : 'text-neutral-600 hover:bg-neutral-100/80 hover:text-neutral-950'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Elevated 5-Tile Summary KPI Grid */}
      {analytics && (
        <section className="grid grid-cols-2 gap-3.5 sm:grid-cols-5">
          <div className="studio-card rounded-2xl p-5">
            <p className="text-xs font-medium text-neutral-500">Total Tasks</p>
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-neutral-950 tabular-nums">
              {analytics.totalTasks}
            </p>
            <p className="mt-1 text-[11px] text-neutral-400">Active workspace ledger</p>
          </div>
          <div className="studio-card rounded-2xl p-5">
            <p className="text-xs font-medium text-neutral-500">Pending Review</p>
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-[#E10613] tabular-nums">
              {analytics.pendingReviewTasks}
            </p>
            <p className="mt-1 text-[11px] text-neutral-400">Awaiting sign-off</p>
          </div>
          <div className="studio-card rounded-2xl p-5">
            <p className="text-xs font-medium text-neutral-500">Approved</p>
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-emerald-700 tabular-nums">
              {analytics.approvedTasks}
            </p>
            <p className="mt-1 text-[11px] text-neutral-400">Cleared deliverables</p>
          </div>
          <div className="studio-card rounded-2xl p-5">
            <p className="text-xs font-medium text-neutral-500">Corrections</p>
            <p className="mt-2 font-display text-3xl font-extrabold tracking-tight text-amber-700 tabular-nums">
              {analytics.correctionTasks}
            </p>
            <p className="mt-1 text-[11px] text-neutral-400">Returned for revision</p>
          </div>
          <div className="studio-card col-span-2 sm:col-span-1 rounded-2xl p-5">
            <p className="text-xs font-medium text-neutral-500">Avg Turnaround</p>
            <p className="mt-2 font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-neutral-950 tabular-nums">
              {analytics.avgCompletionHours}h
            </p>
            <p className="mt-1 font-mono text-[11px] text-neutral-400 tabular-nums">
              {analytics.avgCompletionDays} days average
            </p>
          </div>
        </section>
      )}

      {/* Idle / Available Employees Alert Strip (0 Active Projects) */}
      {idleEmployees.length > 0 && (
        <section
          aria-label="Available employees with no active project"
          className="rounded-2xl border border-amber-300/80 bg-amber-50/75 px-5 py-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-600 text-white">
                <BellRing className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-bold text-amber-950">
                  Available Employees — 0 Active Projects ({idleEmployees.length})
                </p>
                <p className="text-[11px] text-amber-800">
                  Team Manager, Team Lead, and Admin are alerted automatically whenever an employee finishes work with no other active project.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {idleEmployees.map((emp) => (
              <div
                key={emp.id}
                className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs shadow-2xs"
              >
                <div>
                  <span className="font-semibold text-neutral-950">{emp.name}</span>
                  <span className="mx-1.5 text-neutral-300">·</span>
                  <span className="text-neutral-600">{emp.designation}</span>
                </div>
                {canAssign && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubTab('tasks');
                      setShowAssignForm(true);
                      setNewAssigneeId(emp.id);
                    }}
                    className="rounded-lg bg-neutral-950 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#E10613] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Assign Project
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* TAB 1: TASKS ASSIGNMENT & REVIEW (APPROVED / CORRECTION / TRASH) */}
      {effectiveSubTab === 'tasks' && (
        <div className="space-y-6">
          {showAssignForm && canAssign && (
            <form
              onSubmit={handleAssignTask}
              className="studio-card rounded-2xl border-t-2 border-t-[#E10613] p-5 sm:p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-neutral-950">
                    Assign Project or Office CRM Task
                  </h3>
                  <p className="mt-0.5 text-xs text-neutral-500">
                    Assign to an individual employee, broadcast to Everyone, or let Prosmack AI analyze &amp; split work by specialist role.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAiSplitPlan(null);
                    setShowAssignForm(false);
                  }}
                  aria-label="Close task assignment form"
                  className="text-xs font-semibold text-neutral-500 hover:text-neutral-950 cursor-pointer"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="sm:col-span-2">
                  <label htmlFor="assign-title" className="block text-xs font-semibold text-neutral-800">
                    Project / Task Title
                  </label>
                  <input
                    id="assign-title"
                    type="text"
                    required
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g., Product Launch Website, Brand Identity & Promo Reel"
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3.5 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="assign-client" className="block text-xs font-semibold text-neutral-800">
                    Client / Project
                  </label>
                  <input
                    id="assign-client"
                    type="text"
                    value={newClient}
                    onChange={(e) => setNewClient(e.target.value)}
                    placeholder="Client name"
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3.5 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="assign-employee" className="block text-xs font-semibold text-neutral-800">
                    Assign To
                  </label>
                  <select
                    id="assign-employee"
                    value={effectiveAssigneeId}
                    onChange={(e) => {
                      setNewAssigneeId(e.target.value);
                      if (e.target.value !== ASSIGN_AI_AUTO_SPLIT_VALUE) {
                        setAiSplitPlan(null);
                      }
                    }}
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  >
                    <option value={ASSIGN_AI_AUTO_SPLIT_VALUE}>
                      Prosmack AI — Auto-Split &amp; Assign by Role
                    </option>
                    <option value={ASSIGN_EVERYONE_VALUE} disabled={activeEmployees.length === 0}>
                      Everyone — All Active Employees ({activeEmployees.length})
                    </option>
                    {activeEmployees.length > 0 && (
                      <optgroup label={`Individual Employees (Max ${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} Active Projects Each)`}>
                        {activeEmployees.map((emp) => {
                          const load = employeeLoads[emp.id];
                          const count = load?.activeProjectCount ?? 0;
                          const capacity = canAssignProjectToEmployee({
                            userId: emp.id,
                            userName: emp.name,
                            clientOrProject: newClient.trim() || 'Prosmack Client',
                            taskTitle: newTitle.trim() || 'New Project',
                            tasks,
                          });
                          return (
                            <option key={emp.id} value={emp.id} disabled={!capacity.allowed}>
                              {emp.name} — {emp.designation} ({count}/{MAX_ACTIVE_PROJECTS_PER_EMPLOYEE}
                              {!capacity.allowed ? ' · Limit Reached' : ' projects'})
                            </option>
                          );
                        })}
                      </optgroup>
                    )}
                  </select>
                </div>

                <div>
                  <label htmlFor="assign-priority" className="block text-xs font-semibold text-neutral-800">
                    Priority
                  </label>
                  <select
                    id="assign-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as 'high' | 'medium' | 'low')}
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="assign-due" className="block text-xs font-semibold text-neutral-800">
                    Due Date
                  </label>
                  <input
                    id="assign-due"
                    type="date"
                    required
                    value={newDueDate}
                    onChange={(e) => setNewDueDate(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="assign-desc" className="block text-xs font-semibold text-neutral-800">
                      Project Scope / Deliverable Brief
                    </label>
                    <button
                      type="button"
                      disabled={aiBriefBusy}
                      onClick={handleDraftBriefWithAi}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E10613] hover:text-[#B5000E] disabled:opacity-50 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      <span>{aiBriefBusy ? 'Drafting...' : 'Draft Brief with AI'}</span>
                    </button>
                  </div>
                  <input
                    id="assign-desc"
                    type="text"
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    placeholder="Describe deliverables, roles needed, or expectations (used by Prosmack AI when splitting)..."
                    className="mt-1.5 w-full rounded-xl border border-neutral-200/90 bg-neutral-50/70 px-3.5 py-2.5 text-sm text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              {/* Contextual mode banner */}
              {activeEmployees.length === 0 ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    No active employees found yet. Create employee accounts with clear roles/designations in the Team tab first.
                  </span>
                </div>
              ) : effectiveAssigneeId === ASSIGN_EVERYONE_VALUE ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-neutral-200/90 bg-neutral-50 px-3.5 py-2.5 text-xs text-neutral-700">
                  <Users className="h-4 w-4 shrink-0 text-neutral-900" />
                  <span>
                    <strong>Everyone mode:</strong> Assigns this project to eligible active employees (max {MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects per employee; anyone already at {MAX_ACTIVE_PROJECTS_PER_EMPLOYEE}/{MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} is automatically skipped).
                  </span>
                </div>
              ) : effectiveAssigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-neutral-200/90 bg-neutral-50 px-3.5 py-2.5 text-xs text-neutral-700">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#E10613]" />
                  <span>
                    <strong>AI Role-Based Auto-Split:</strong> Prosmack AI analyzes this project, splits deliverables by specialist role, and respects the max {MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects per employee cap ({activeEmployees.length} active on roster). Click <strong>Analyze &amp; Split by Role (AI)</strong> to preview first, or submit to auto-assign immediately.
                  </span>
                </div>
              ) : selectedIndividualCapacity && !selectedIndividualCapacity.allowed ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                  <span>{selectedIndividualCapacity.reason}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-100 pt-4">
                <button
                  type="button"
                  disabled={aiSplitBusy || assignBusy || activeEmployees.length === 0}
                  onClick={handleAnalyzeProjectSplit}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-neutral-900 bg-white px-4 py-2 text-xs font-semibold text-neutral-950 hover:bg-neutral-950 hover:text-white disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {aiSplitBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Layers className="h-3.5 w-3.5" />
                  )}
                  <span>{aiSplitBusy ? 'Analyzing Project...' : 'Analyze & Split by Role (AI)'}</span>
                </button>

                <button
                  type="submit"
                  disabled={
                    assignBusy ||
                    aiSplitBusy ||
                    activeEmployees.length === 0 ||
                    Boolean(selectedIndividualCapacity && !selectedIndividualCapacity.allowed)
                  }
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#E10613] px-5 py-2 text-xs font-semibold text-white shadow-[0_2px_10px_rgba(225,6,19,0.2)] hover:bg-[#B5000E] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {assignBusy ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>
                        {effectiveAssigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE
                          ? 'Analyzing & Auto-Assigning...'
                          : 'Assigning...'}
                      </span>
                    </>
                  ) : effectiveAssigneeId === ASSIGN_AI_AUTO_SPLIT_VALUE ? (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Auto-Split &amp; Assign with AI</span>
                    </>
                  ) : effectiveAssigneeId === ASSIGN_EVERYONE_VALUE ? (
                    <>
                      <Users className="h-3.5 w-3.5" />
                      <span>Assign to Everyone ({activeEmployees.length})</span>
                    </>
                  ) : (
                    <span>Assign Task Now</span>
                  )}
                </button>
              </div>

              {/* Editable Prosmack AI Project Split Preview Panel */}
              {aiSplitPlan && (
                <div className="mt-2 rounded-2xl border border-neutral-200/90 bg-neutral-50/70 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-200/80 pb-3.5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-[#E10613]" />
                        <h4 className="font-display text-sm font-bold text-neutral-950">
                          Prosmack AI Project Analysis &amp; Role Split
                        </h4>
                      </div>
                      <p className="text-xs leading-relaxed text-neutral-600">{aiSplitPlan.projectSummary}</p>
                      {aiSplitPlan.requiredRoles.length > 0 && (
                        <p className="text-[11px] font-medium text-neutral-500">
                          Required roles:{' '}
                          <span className="font-semibold text-neutral-900">
                            {aiSplitPlan.requiredRoles.join(' · ')}
                          </span>
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setAiSplitPlan(null)}
                      className="text-xs font-semibold text-neutral-500 hover:text-neutral-950 cursor-pointer"
                    >
                      Dismiss Plan
                    </button>
                  </div>

                  {aiSplitPlan.subtasks.length > 0 && (
                    <div className="space-y-3">
                      {aiSplitPlan.subtasks.map((sub, idx) => (
                        <div
                          key={sub.id}
                          className="rounded-xl border border-neutral-200/90 bg-white p-3.5 sm:p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-neutral-400">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span className="font-semibold text-[#E10613]">{sub.requiredRole}</span>
                              <span className="text-neutral-300">•</span>
                              <span className="text-neutral-500">{sub.rationale}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeSplitSubtask(sub.id)}
                              aria-label={`Remove split task ${sub.title}`}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-400 hover:text-red-700 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Remove</span>
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-semibold text-neutral-600">
                                Deliverable Title
                              </label>
                              <input
                                type="text"
                                value={sub.title}
                                onChange={(e) => updateSplitSubtask(sub.id, { title: e.target.value })}
                                className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-3 py-1.5 text-xs font-medium text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-neutral-600">
                                Assigned Specialist
                              </label>
                              <select
                                value={sub.assignedToId}
                                onChange={(e) => updateSplitSubtask(sub.id, { assignedToId: e.target.value })}
                                className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-2.5 py-1.5 text-xs font-medium text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                              >
                                {activeEmployees.map((emp) => {
                                  const load = employeeLoads[emp.id];
                                  const count = load?.activeProjectCount ?? 0;
                                  const capacity = canAssignProjectToEmployee({
                                    userId: emp.id,
                                    userName: emp.name,
                                    clientOrProject: newClient.trim() || newTitle.trim() || 'Prosmack Client',
                                    taskTitle: sub.title,
                                    tasks,
                                  });
                                  return (
                                    <option key={emp.id} value={emp.id} disabled={!capacity.allowed}>
                                      {emp.name} — {emp.designation} ({count}/{MAX_ACTIVE_PROJECTS_PER_EMPLOYEE}
                                      {!capacity.allowed ? ' · Limit Reached' : ''})
                                    </option>
                                  );
                                })}
                              </select>
                            </div>
                            <div className="grid grid-cols-2 gap-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-neutral-600">Priority</label>
                                <select
                                  value={sub.priority}
                                  onChange={(e) =>
                                    updateSplitSubtask(sub.id, {
                                      priority: e.target.value as 'high' | 'medium' | 'low',
                                    })
                                  }
                                  className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-2 py-1.5 text-xs text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                                >
                                  <option value="high">High</option>
                                  <option value="medium">Medium</option>
                                  <option value="low">Low</option>
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-neutral-600">Due</label>
                                <input
                                  type="date"
                                  value={sub.dueDate}
                                  onChange={(e) => updateSplitSubtask(sub.id, { dueDate: e.target.value })}
                                  className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-2 py-1.5 text-xs text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none"
                                />
                              </div>
                            </div>
                            <div className="sm:col-span-2 lg:col-span-4">
                              <label className="block text-[11px] font-semibold text-neutral-600">
                                Role Deliverable Brief
                              </label>
                              <input
                                type="text"
                                value={sub.description}
                                onChange={(e) => updateSplitSubtask(sub.id, { description: e.target.value })}
                                className="mt-1 w-full rounded-lg border border-neutral-200 bg-neutral-50/70 px-3 py-1.5 text-xs text-neutral-800 focus:border-[#E10613] focus:bg-white focus:outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {aiSplitPlan.unfilledRoles.length > 0 && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        <span>Specialist Role Gaps (Not Matched on Current Roster)</span>
                      </div>
                      <ul className="space-y-1 pl-5 text-xs text-amber-800 list-disc">
                        {aiSplitPlan.unfilledRoles.map((gap, i) => (
                          <li key={`${gap.role}-${i}`}>
                            <strong>{gap.role}:</strong> {gap.suggestedDeliverable || gap.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {aiSplitPlan.subtasks.length > 0 && (
                    <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                      <button
                        type="button"
                        disabled={batchAssignBusy}
                        onClick={handleConfirmSplitTasks}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-neutral-950 px-5 py-2 text-xs font-semibold text-white hover:bg-[#E10613] disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {batchAssignBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {batchAssignBusy
                            ? 'Assigning Split Tasks...'
                            : `Confirm & Assign ${aiSplitPlan.subtasks.length} Split Task${aiSplitPlan.subtasks.length === 1 ? '' : 's'}`}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </form>
          )}

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-bold text-neutral-950">Project Submissions &amp; Task Queue</h2>
            <div className="flex flex-wrap gap-1 rounded-lg border border-neutral-200 bg-neutral-50 p-1">
              {[
                ['all', 'Active Projects'],
                ['pending', 'Pending Review'],
                [TaskStatus.IN_PROGRESS, 'In Progress'],
                [TaskStatus.CORRECTION_REQUESTED, 'Correction'],
                [TaskStatus.APPROVED, `Approved (${approvedCount})`],
                [TaskStatus.TRASHED, `Trash (${trashedCount})`],
              ].map(([val, lbl]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => {
                    setStatusFilter(val);
                    setConfirmEmptyTrash(false);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === val ? 'bg-white text-neutral-950 shadow-xs' : 'text-neutral-600 hover:text-neutral-950'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Trash Filter Action Bar: Remove All Trashed Tasks Entirely */}
          {statusFilter === TaskStatus.TRASHED && trashedCount > 0 && canDelete && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E10613]/25 bg-[#FEF2F2]/60 px-4 py-3 text-xs">
              <p className="font-medium text-neutral-800">
                Showing <span className="font-mono font-bold text-[#E10613]">{trashedCount}</span> trashed project(s). Remove them individually or clear all trashed tasks permanently.
              </p>
              {confirmEmptyTrash ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={emptyTrashBusy}
                    onClick={handleEmptyTrash}
                    className="min-h-[34px] rounded-lg bg-[#E10613] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
                  >
                    {emptyTrashBusy ? 'Removing...' : 'Confirm Remove All'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEmptyTrash(false)}
                    className="min-h-[34px] rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmEmptyTrash(true)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#E10613] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Remove All Trashed Tasks</span>
                </button>
              )}
            </div>
          )}

          {filteredTasks.length === 0 ? (
            <div className="rounded-2xl border border-neutral-200 bg-neutral-50/50 p-10 text-center">
              <p className="text-sm font-medium text-neutral-800">
                {statusFilter === TaskStatus.TRASHED ? 'Trash is empty' : 'No projects in this filter'}
              </p>
              <p className="mt-1 text-xs text-neutral-500">
                {statusFilter === TaskStatus.TRASHED
                  ? 'Trashed projects appear here so you can review or permanently remove them.'
                  : 'Switch filter tabs above or assign a new task.'}
              </p>
            </div>
          ) : (
          <div className="space-y-4">
            {filteredTasks.map((task) => {
              const duration = calculateTaskDuration(task.assignedAt, task.completedAt || task.submittedAt);
              return (
                <article
                  key={task.id}
                  className="rounded-2xl border border-neutral-200 bg-white p-5 transition-colors hover:border-neutral-300"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-neutral-700">{task.id}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-neutral-900">{task.assignedToName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{task.clientOrProject}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Time Taken: {duration.formatted}</span>
                    </div>
                    <span
                      className={`font-semibold ${
                        task.status === TaskStatus.APPROVED
                          ? 'text-emerald-700'
                          : task.status === TaskStatus.CORRECTION_REQUESTED || task.status === TaskStatus.TRASHED
                            ? 'text-[#E10613]'
                            : 'text-neutral-900'
                      }`}
                    >
                      {STATUS_TEXT[task.status]} · {task.progressPercent}%
                    </span>
                  </div>

                  <div className="mt-2 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div className="flex-1">
                      <h3 className="font-display text-base font-bold text-neutral-950">{task.title}</h3>
                      <p className="mt-1 text-sm text-neutral-600">{task.description}</p>

                      {/* Progress bar */}
                      <div className="mt-3 flex items-center gap-3">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-neutral-100">
                          <div
                            className="h-full rounded-full bg-[#E10613] transition-all"
                            style={{ width: `${task.progressPercent}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs font-semibold text-neutral-800 tabular-nums">
                          {task.progressPercent}%
                        </span>
                      </div>

                      {task.latestEmployeeNote && (
                        <p className="mt-2.5 text-xs text-neutral-700">
                          <span className="font-semibold text-neutral-900">Employee Update: </span>
                          {task.latestEmployeeNote}
                        </p>
                      )}

                      {task.attachments.length > 0 && (
                        <div className="mt-4 border-t border-neutral-100 pt-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[11px] font-semibold text-neutral-600">
                              Submitted Deliverables ({task.attachments.length})
                            </p>
                            <span className="text-[11px] text-neutral-400">View directly inside app</span>
                          </div>
                          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {task.attachments.map((att, idx) => {
                              const kind = classifyDocumentViewerKind(att.fileName, att.mimeType);
                              return (
                                <div
                                  key={att.id}
                                  className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50/80 px-2.5 py-2 hover:border-[#E10613]/60 transition-colors"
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
                                    className="flex flex-1 items-center gap-2 text-left min-w-0 cursor-pointer"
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
                                      className="inline-flex h-7 items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 text-[11px] font-semibold text-neutral-900 hover:border-[#E10613] hover:text-[#E10613] cursor-pointer"
                                    >
                                      <Eye className="h-3 w-3" />
                                      <span>View</span>
                                    </button>
                                    {canDelete && (
                                      <button
                                        type="button"
                                        onClick={() => setPendingDeleteAtt({ taskId: task.id, attachment: att })}
                                        aria-label={`Delete ${att.fileName}`}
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
                    </div>

                    {/* Admin Review Controls: Approved / Correction / Trash */}
                    <div className="w-full lg:w-80 shrink-0 space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50/70 p-3.5">
                      <label htmlFor={`rev-${task.id}`} className="block text-[11px] font-semibold text-neutral-700">
                        Project Review Decision
                      </label>
                      {task.status === TaskStatus.APPROVED ? (
                        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                          <Check className="h-3.5 w-3.5" />
                          <span>Approved{task.completedAt ? ` on ${new Date(task.completedAt).toLocaleDateString()}` : ''}</span>
                        </div>
                      ) : canReview ? (
                        <>
                          <input
                            id={`rev-${task.id}`}
                            type="text"
                            value={reviewFeedback[task.id] ?? ''}
                            onChange={(e) => setReviewFeedback((prev) => ({ ...prev, [task.id]: e.target.value }))}
                            placeholder="Add review note or correction instructions..."
                            className="w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                          />
                          <div className="grid grid-cols-3 gap-1.5">
                            <button
                              type="button"
                              disabled={reviewBusyId === task.id}
                              onClick={() => handleReviewDecision(task.id, ReviewDecision.APPROVED)}
                              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg bg-neutral-950 px-2 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800 transition-colors cursor-pointer"
                            >
                              <Check className="h-3.5 w-3.5" />
                              <span>Approved</span>
                            </button>
                            <button
                              type="button"
                              disabled={reviewBusyId === task.id}
                              onClick={() => handleReviewDecision(task.id, ReviewDecision.CORRECTION)}
                              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg bg-[#E10613] px-2 py-1.5 text-xs font-semibold text-white hover:bg-[#B5000E] transition-colors cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Correction</span>
                            </button>
                            <button
                              type="button"
                              disabled={reviewBusyId === task.id}
                              onClick={() => handleReviewDecision(task.id, ReviewDecision.TRASH)}
                              className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-xs font-semibold text-neutral-700 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Trash</span>
                            </button>
                          </div>
                          {canDelete && (
                            <div className="pt-1.5 border-t border-neutral-200/80 flex items-center justify-end">
                              {confirmDeleteTaskId === task.id ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={deleteTaskBusyId === task.id}
                                    onClick={() => handleDeleteTask(task)}
                                    className="rounded-md bg-[#E10613] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
                                  >
                                    {deleteTaskBusyId === task.id ? 'Deleting...' : 'Confirm Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteTaskId(null)}
                                    className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-[11px] font-semibold text-neutral-700 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTaskId(task.id)}
                                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-neutral-600 hover:text-[#E10613] cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Delete Project</span>
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      ) : (
                        <p className="text-xs text-neutral-500">
                          Project review controls are currently disabled by the Developer Master Controller.
                        </p>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
          )}
        </div>
      )}

      {/* TAB: AI WORK SCHEDULE & PROGRESS */}
      {effectiveSubTab === 'schedule' && (
        <WorkSchedulePanel
          mode="admin"
          currentUser={currentUser}
          users={users}
          schedules={workSchedules}
          onRefresh={onRefresh}
          onToast={onToast}
        />
      )}

      {/* TAB 2: EMPLOYEE PERFORMANCE (HOURS/DAYS) & MONTHLY SUMMARY DASHBOARD */}
      {effectiveSubTab === 'analytics' && analytics && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-neutral-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-bold text-neutral-950">
                    Monthly Throughput — {analytics.monthLabel}
                  </h3>
                  <p className="text-xs text-neutral-500">Weekly assigned, approved, and correction volumes</p>
                </div>
              </div>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.weeklyThroughput}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="week" tick={{ fontSize: 12, fill: '#525252' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#525252' }} />
                    <Tooltip />
                    <Bar dataKey="assigned" name="Assigned" fill="#d4d4d4" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="approved" name="Approved" fill="#171717" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="corrections" name="Corrections" fill="#E10613" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className="rounded-2xl border border-neutral-200 bg-white p-5">
              <h3 className="font-display text-base font-bold text-neutral-950">
                Average Task Completion Time (Hours)
              </h3>
              <p className="text-xs text-neutral-500">How many hours each employee takes from assignment to submission</p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.employeePerformance}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" />
                    <XAxis dataKey="userName" tick={{ fontSize: 11, fill: '#525252' }} />
                    <YAxis tick={{ fontSize: 12, fill: '#525252' }} />
                    <Tooltip />
                    <Bar dataKey="avgCompletionHours" name="Avg Hours / Task" fill="#E10613" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          {/* High-Density Performance Table */}
          <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-5 py-4">
              <div>
                <h3 className="font-display text-base font-bold text-neutral-950">
                  Employee Performance by Hours &amp; Days Taken
                </h3>
                <p className="text-xs text-neutral-500">
                  Turnaround speed, approval ratio, correction counts, and logged attendance hours
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Employee</th>
                    <th className="px-4 py-3 font-semibold">Department</th>
                    <th className="px-4 py-3 font-semibold text-right">Assigned</th>
                    <th className="px-4 py-3 font-semibold text-right">Approved</th>
                    <th className="px-4 py-3 font-semibold text-right">Correction</th>
                    <th className="px-4 py-3 font-semibold text-right">Avg Hours</th>
                    <th className="px-4 py-3 font-semibold text-right">Avg Days</th>
                    <th className="px-4 py-3 font-semibold text-right">Logged Hrs</th>
                    <th className="px-5 py-3 font-semibold text-right">On-Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100 tabular-nums">
                  {analytics.employeePerformance.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-5 py-8 text-center text-xs text-neutral-500">
                        No employee records yet. Add employees in Master Controller to start tracking performance.
                      </td>
                    </tr>
                  ) : (
                    analytics.employeePerformance.map((row) => (
                      <tr key={row.userId} className="hover:bg-neutral-50/70">
                        <td className="px-5 py-3.5 font-semibold text-neutral-950">{row.userName}</td>
                        <td className="px-4 py-3.5 text-neutral-600">{row.department}</td>
                        <td className="px-4 py-3.5 text-right">{row.totalAssigned}</td>
                        <td className="px-4 py-3.5 text-right font-semibold text-emerald-700">{row.approvedCount}</td>
                        <td className="px-4 py-3.5 text-right font-semibold text-[#E10613]">{row.correctionCount}</td>
                        <td className="px-4 py-3.5 text-right font-mono">{row.avgCompletionHours.toFixed(1)}h</td>
                        <td className="px-4 py-3.5 text-right font-mono">{row.avgCompletionDays.toFixed(2)}d</td>
                        <td className="px-4 py-3.5 text-right font-mono">{row.totalLoggedHours.toFixed(1)}h</td>
                        <td className="px-5 py-3.5 text-right font-mono font-semibold">{row.onTimeRatePercent}%</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB: CALENDAR-WISE ATTENDANCE REPORT */}
      {effectiveSubTab === 'attendance' && (
        <AttendanceCalendarReport
          currentUser={currentUser}
          users={users}
          attendanceLogs={attendanceLogs}
          canExport={canExport}
          onToast={onToast}
        />
      )}

      {/* TAB 3: POST-12 PM DAILY PROGRESS REPORTS & ATTENDANCE LOGS */}
      {effectiveSubTab === 'reports' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="lg:col-span-7 rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-4">
              <div>
                <h3 className="font-display text-base font-bold text-neutral-950">
                  Daily Progress Reports (Post-12:00 PM)
                </h3>
                <p className="text-xs text-neutral-500">Brief daily descriptions, updated statuses, and additional notes</p>
              </div>
              <FileText className="h-4 w-4 text-neutral-400" />
            </div>
            <div className="mt-4 divide-y divide-neutral-100">
              {dailyReports.length === 0 ? (
                <p className="py-8 text-center text-xs text-neutral-500">No daily progress reports filed yet.</p>
              ) : (
                dailyReports.map((rep) => (
                  <div key={rep.id} className="py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-neutral-950">{rep.userName}</span>
                        <span className="mx-1.5 text-neutral-300">·</span>
                        <span className="text-neutral-600">{rep.updatedStatus}</span>
                      </div>
                      <span className="font-mono font-bold text-[#E10613] tabular-nums">
                        {rep.overallProgressPercent}%
                      </span>
                    </div>
                    <p className="mt-2 text-sm leading-relaxed text-neutral-700">{rep.briefDescription}</p>
                    {rep.additionalNotes && (
                      <p className="mt-1.5 text-xs text-neutral-500">
                        <span className="font-semibold text-neutral-700">Additional Notes: </span>
                        {rep.additionalNotes}
                      </p>
                    )}
                    <p className="mt-2 text-[11px] text-neutral-400 tabular-nums">
                      {rep.date} · Filed at {new Date(rep.submittedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="lg:col-span-5 rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-4">
              <div>
                <h3 className="font-display text-base font-bold text-neutral-950">Employee Login / Logoff Shifts</h3>
                <p className="text-xs text-neutral-500">Real-time work clock logs</p>
              </div>
              <Clock className="h-4 w-4 text-neutral-400" />
            </div>
            <div className="mt-4 divide-y divide-neutral-100 text-xs tabular-nums">
              {attendanceLogs.length === 0 ? (
                <p className="py-8 text-center text-xs text-neutral-500">No attendance shift logs recorded yet.</p>
              ) : (
                attendanceLogs.map((log) => (
                  <div key={log.id} className="py-3 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-neutral-950">{log.userName}</p>
                      <p className="mt-0.5 text-neutral-500">
                        {log.date} · {log.workMode} ·{' '}
                        {new Date(log.loginTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {log.logoffTime
                          ? ` – ${new Date(log.logoffTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                          : ' – Active'}
                      </p>
                    </div>
                    <span className={`font-semibold ${log.status === 'active' ? 'text-[#E10613]' : 'text-neutral-700'}`}>
                      {log.status === 'active' ? 'Logged In' : `${(log.durationMinutes / 60).toFixed(1)} hrs`}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: MASTER CONTROLLER — ADMIN CONTROL, EMPLOYEE CONTROL & DIRECTORY */}
      {effectiveSubTab === 'team' && canManageTeam && (
        <div className="space-y-6">
          {/* Developer-Only Admin Control & Employee Control Permission Matrix */}
          {isDeveloper && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* ADMIN CONTROL PANEL */}
              <section className="studio-card rounded-2xl p-6">
                <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-950 text-[#FF3B47]">
                      <Shield className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold text-neutral-950">Admin Control</h2>
                      <p className="text-xs text-neutral-500">Manage permissions for all Admin accounts</p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-neutral-400 tabular-nums">
                    {Object.values(roleControls.admin).filter(Boolean).length} of 6 active
                  </span>
                </div>

                <div className="mt-4 divide-y divide-neutral-100">
                  {(
                    [
                      ['canAssignTasks', 'Assign Tasks', 'Allow Admins to assign new tasks to employees'],
                      ['canReviewProjects', 'Review Projects', 'Allow Approved, Correction, and Trash project decisions'],
                      ['canDeleteProjects', 'Delete Projects & Empty Trash', 'Allow Admins to permanently delete projects or remove all trashed tasks'],
                      ['canManageEmployees', 'Manage Employee Accounts', 'Allow Admins to create, suspend, or reset employee accounts'],
                      ['canExportReports', 'Export CRM Reports', 'Allow downloading CSV and JSON performance reports'],
                      ['canAccessNewsroom', 'Newsroom Intelligence', 'Allow Admins to access Panel 2 Prosmack Newsroom'],
                    ] as Array<[keyof AdminControlSettings, string, string]>
                  ).map(([key, label, desc]) => {
                    const enabled = roleControls.admin[key];
                    const busy = controlBusyKey === `admin.${key}`;
                    return (
                      <div key={key} className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-0">
                        <div>
                          <p className="text-xs font-semibold text-neutral-950">{label}</p>
                          <p className="mt-0.5 text-[11px] text-neutral-500">{desc}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={`Admin ${label}`}
                          disabled={busy}
                          onClick={() => handleToggleAdminControl(key)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                            enabled ? 'bg-[#E10613]' : 'bg-neutral-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                              enabled ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* EMPLOYEE CONTROL PANEL */}
              <section className="studio-card rounded-2xl p-6">
                <div className="flex items-center justify-between border-b border-neutral-100 pb-4">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-950 text-[#FF3B47]">
                      <UserCheck className="h-4 w-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold text-neutral-950">Employee Control</h2>
                      <p className="text-xs text-neutral-500">Manage permissions for all Employee accounts</p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-neutral-400 tabular-nums">
                    {Object.values(roleControls.employee).filter(Boolean).length} of 5 active
                  </span>
                </div>

                <div className="mt-4 divide-y divide-neutral-100">
                  {(
                    [
                      ['canClockAttendance', 'Work Login / Logoff', 'Allow Employees to clock in and log off daily work shifts'],
                      ['canUpdateTaskProgress', 'Task Progress & Submit', 'Allow updating completion % and submitting finished work'],
                      ['canUploadAttachments', 'Attach Files & Images', 'Allow uploading task images and document deliverables'],
                      ['canSubmitDailyReports', 'Post-12 PM Daily Reports', 'Allow filing daily progress descriptions and notes'],
                      ['canAccessNewsroom', 'Newsroom Intelligence', 'Allow Employees to access Panel 2 Prosmack Newsroom'],
                    ] as Array<[keyof EmployeeControlSettings, string, string]>
                  ).map(([key, label, desc]) => {
                    const enabled = roleControls.employee[key];
                    const busy = controlBusyKey === `employee.${key}`;
                    return (
                      <div key={key} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                        <div>
                          <p className="text-xs font-semibold text-neutral-950">{label}</p>
                          <p className="text-[11px] text-neutral-500">{desc}</p>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={`Employee ${label}`}
                          disabled={busy}
                          onClick={() => handleToggleEmployeeControl(key)}
                          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                            enabled ? 'bg-[#E10613]' : 'bg-neutral-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                              enabled ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <section className="lg:col-span-7 overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <div className="flex flex-col gap-3 border-b border-neutral-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-neutral-950">
                  {isDeveloper ? 'Master Controller — Admin & Employee Directory' : 'Prosmack Team Directory'}
                </h2>
                <p className="text-xs text-neutral-500">
                  {isDeveloper
                    ? 'Create, edit, reset passwords, suspend, or remove Admin and Employee login credentials.'
                    : 'Manage Employee team accounts and reset employee credentials.'}
                </p>
              </div>
              <div className="flex items-center gap-1 overflow-x-auto rounded-lg border border-neutral-200 bg-neutral-50 p-1 shrink-0">
                {(
                  [
                    ['all', `All (${users.length})`],
                    [UserRole.ADMIN, `Admins (${users.filter((u) => u.role === UserRole.ADMIN).length})`],
                    [UserRole.EMPLOYEE, `Employees (${users.filter((u) => u.role === UserRole.EMPLOYEE).length})`],
                    ...(isDeveloper
                      ? [[UserRole.DEVELOPER, `Dev (${users.filter((u) => u.role === UserRole.DEVELOPER).length})`] as const]
                      : []),
                  ] as Array<['all' | UserRole, string]>
                ).map(([roleKey, label]) => (
                  <button
                    key={roleKey}
                    type="button"
                    onClick={() => setRoleFilter(roleKey)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                      roleFilter === roleKey
                        ? 'bg-white text-neutral-950 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-950'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-neutral-100">
              {filteredUsers.map((u) => {
                const canManage = isDeveloper || u.role === UserRole.EMPLOYEE;
                const isSelf = u.id === currentUser.id;
                const isEditing = editingUserId === u.id;
                const isConfirmingDelete = confirmDeleteId === u.id;

                return (
                  <div key={u.id} className="px-5 py-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-neutral-950">
                          {u.name}{' '}
                          <span className="font-mono font-semibold text-[#E10613]">
                            · {u.role.toUpperCase()}
                          </span>
                          {!u.active && (
                            <span className="ml-2 font-mono text-neutral-400">· SUSPENDED</span>
                          )}
                        </p>
                        <p className="mt-0.5 text-neutral-600">
                          <span className="font-mono text-neutral-900">{u.email}</span>
                          <span className="mx-1.5 text-neutral-300">·</span>
                          <span>{u.department}</span>
                          <span className="mx-1.5 text-neutral-300">·</span>
                          <span>{u.designation}</span>
                          {u.role === UserRole.EMPLOYEE && u.active !== false && (() => {
                            const load = employeeLoads[u.id] || getEmployeeProjectLoad(u.id, tasks);
                            return (
                              <>
                                <span className="mx-1.5 text-neutral-300">·</span>
                                <span
                                  className={`font-mono text-[11px] font-semibold ${
                                    load.isAtLimit
                                      ? 'text-[#E10613]'
                                      : load.isIdle
                                        ? 'text-amber-700'
                                        : 'text-emerald-700'
                                  }`}
                                >
                                  {load.isIdle
                                    ? `Available (0/${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} projects)`
                                    : `${load.activeProjectCount}/${MAX_ACTIVE_PROJECTS_PER_EMPLOYEE} active projects`}
                                </span>
                              </>
                            );
                          })()}
                        </p>
                      </div>

                      {canManage && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingUserId(null) : startEditUser(u))}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-800 hover:border-neutral-900 transition-colors cursor-pointer"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{isEditing ? 'Close' : 'Edit / Password'}</span>
                          </button>

                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => handleToggleActive(u)}
                              className="min-h-[34px] rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-800 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer"
                            >
                              {u.active ? 'Suspend' : 'Restore'}
                            </button>
                          )}

                          {isDeveloper && !isSelf && (
                            isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={deleteBusyId === u.id}
                                  onClick={() => handleDeleteUser(u)}
                                  className="min-h-[34px] rounded-lg bg-[#E10613] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
                                >
                                  {deleteBusyId === u.id ? 'Deleting...' : 'Confirm Delete'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="min-h-[34px] rounded-lg border border-neutral-200 px-2 py-1 text-xs font-semibold text-neutral-600 hover:text-neutral-950 cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(u.id)}
                                aria-label={`Delete ${u.name}`}
                                className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-neutral-200 bg-white px-2 text-neutral-500 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )
                          )}
                        </div>
                      )}
                    </div>

                    {/* Inline Edit & Password Reset Panel */}
                    {isEditing && (
                      <form
                        onSubmit={(e) => handleSaveEditUser(e, u.id)}
                        className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50/80 p-4 space-y-3"
                      >
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          {isDeveloper && (
                            <>
                              <div>
                                <label htmlFor={`edit-name-${u.id}`} className="block text-[11px] font-semibold text-neutral-700">
                                  Full Name
                                </label>
                                <input
                                  id={`edit-name-${u.id}`}
                                  type="text"
                                  required
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label htmlFor={`edit-login-${u.id}`} className="block text-[11px] font-semibold text-neutral-700">
                                  Login ID
                                </label>
                                <input
                                  id={`edit-login-${u.id}`}
                                  type="text"
                                  required
                                  value={editLoginId}
                                  onChange={(e) => setEditLoginId(e.target.value)}
                                  className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#E10613] focus:outline-none"
                                />
                              </div>
                            </>
                          )}

                          <div>
                            <label htmlFor={`edit-dept-${u.id}`} className="block text-[11px] font-semibold text-neutral-700">
                              Department
                            </label>
                            <input
                              id={`edit-dept-${u.id}`}
                              type="text"
                              value={editDept}
                              onChange={(e) => setEditDept(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                            />
                          </div>

                          <div>
                            <label htmlFor={`edit-desig-${u.id}`} className="block text-[11px] font-semibold text-neutral-700">
                              Designation
                            </label>
                            <input
                              id={`edit-desig-${u.id}`}
                              type="text"
                              list="prosmack-designation-presets"
                              value={editDesig}
                              onChange={(e) => setEditDesig(e.target.value)}
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                            />
                          </div>

                          {isDeveloper && !isSelf && (
                            <div>
                              <label htmlFor={`edit-role-${u.id}`} className="block text-[11px] font-semibold text-neutral-700">
                                Role
                              </label>
                              <select
                                id={`edit-role-${u.id}`}
                                value={editRole}
                                onChange={(e) => setEditRole(e.target.value as UserRole)}
                                className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                              >
                                <option value={UserRole.ADMIN}>Admin</option>
                                <option value={UserRole.EMPLOYEE}>Employee</option>
                                <option value={UserRole.DEVELOPER}>Developer</option>
                              </select>
                            </div>
                          )}

                          <div className={isDeveloper && !isSelf ? '' : 'sm:col-span-2'}>
                            <label htmlFor={`edit-pass-${u.id}`} className="flex items-center gap-1 text-[11px] font-semibold text-neutral-700">
                              <KeyRound className="h-3 w-3 text-[#E10613]" />
                              <span>Set / Reset Password (optional)</span>
                            </label>
                            <input
                              id={`edit-pass-${u.id}`}
                              type="password"
                              minLength={4}
                              value={editPassword}
                              onChange={(e) => setEditPassword(e.target.value)}
                              placeholder="Enter new password (min 4 chars)"
                              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-[#E10613] focus:outline-none"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingUserId(null)}
                            className="min-h-[34px] rounded-lg border border-neutral-300 bg-white px-3 py-1 text-xs font-semibold text-neutral-700 hover:text-neutral-950 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={editBusy}
                            className="min-h-[34px] rounded-lg bg-[#E10613] px-4 py-1 text-xs font-semibold text-white hover:bg-[#B5000E] disabled:opacity-60 cursor-pointer"
                          >
                            {editBusy ? 'Saving...' : 'Save Changes'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right Panel: Create Admin / Employee Account */}
          <section className="lg:col-span-5 rounded-2xl border border-neutral-200 bg-white p-5 sm:p-6">
            <div className="flex items-center gap-2">
              <UserPlus className="h-4 w-4 text-[#E10613]" />
              <h3 className="font-display text-base font-bold text-neutral-950">
                {isDeveloper ? 'Create Admin / Employee Account' : 'Add Employee Account'}
              </h3>
            </div>
            <p className="mt-1 text-xs text-neutral-500">
              {isDeveloper
                ? 'New credentials work immediately on the All-in-One Login Portal and auto-route to the selected role.'
                : 'New employee credentials work immediately on the All-in-One Login Portal.'}
            </p>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3.5">
              {isDeveloper && (
                <div>
                  <label htmlFor="u-role" className="block text-xs font-semibold text-neutral-800">
                    Account Role
                  </label>
                  <select
                    id="u-role"
                    value={uRole}
                    onChange={(e) => setURole(e.target.value as UserRole)}
                    className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                  >
                    <option value={UserRole.ADMIN}>Admin (Operations Hub)</option>
                    <option value={UserRole.EMPLOYEE}>Employee (Daily Workspace)</option>
                    <option value={UserRole.DEVELOPER}>Developer (Master Controller)</option>
                  </select>
                </div>
              )}

              <div>
                <label htmlFor="u-name" className="block text-xs font-semibold text-neutral-800">
                  Full Name
                </label>
                <input
                  id="u-name"
                  type="text"
                  required
                  value={uName}
                  onChange={(e) => setUName(e.target.value)}
                  placeholder="Enter Full Name"
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="u-login-id" className="block text-xs font-semibold text-neutral-800">
                  Login ID
                </label>
                <input
                  id="u-login-id"
                  type="text"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  value={uLoginId}
                  onChange={(e) => setULoginId(e.target.value)}
                  placeholder="Enter Login ID"
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono text-sm focus:border-[#E10613] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="u-pass" className="block text-xs font-semibold text-neutral-800">
                  Login Password
                </label>
                <input
                  id="u-pass"
                  type="password"
                  required
                  minLength={4}
                  value={uPassword}
                  onChange={(e) => setUPassword(e.target.value)}
                  placeholder="Min 4 characters"
                  className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="u-dept" className="block text-xs font-semibold text-neutral-800">
                    Department
                  </label>
                  <input
                    id="u-dept"
                    type="text"
                    value={uDept}
                    onChange={(e) => setUDept(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="u-desig" className="block text-xs font-semibold text-neutral-800">
                    Designation
                  </label>
                  <input
                    id="u-desig"
                    type="text"
                    list="prosmack-designation-presets"
                    value={uDesig}
                    onChange={(e) => setUDesig(e.target.value)}
                    placeholder="e.g., Team Manager, Team Lead, UI/UX Designer"
                    className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm focus:border-[#E10613] focus:outline-none"
                  />
                  <datalist id="prosmack-designation-presets">
                    <option value="Team Manager" />
                    <option value="Team Lead" />
                    <option value="UI/UX Designer" />
                    <option value="Frontend Developer" />
                    <option value="Backend Developer" />
                    <option value="Video Editor" />
                    <option value="Copywriter" />
                    <option value="Digital Strategist" />
                    <option value="Project Coordinator" />
                  </datalist>
                </div>
              </div>

              <button
                type="submit"
                disabled={userBusy}
                className="w-full min-h-[42px] rounded-lg bg-[#E10613] py-2.5 text-xs font-semibold text-white hover:bg-[#B5000E] disabled:opacity-60 cursor-pointer"
              >
                {userBusy ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>
          </section>
          </div>
        </div>
      )}

      {/* TAB 5: DEVELOPER MASTER DATA CONSOLE */}
      {effectiveSubTab === 'master' && isDeveloper && (
        <div className="space-y-6">
          {devStats && (
            <div className="grid grid-cols-2 sm:grid-cols-6 divide-x divide-neutral-200 rounded-2xl border border-neutral-200 bg-white">
              {Object.entries(devStats).map(([key, val]) => (
                <div key={key} className="p-4">
                  <p className="text-[11px] text-neutral-500">{key.replace(/([A-Z])/g, ' $1')}</p>
                  <p className="mt-1 font-mono text-xl font-bold text-neutral-950 tabular-nums">{val}</p>
                </div>
              ))}
            </div>
          )}

          <section className="overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <div className="flex items-center justify-between border-b border-neutral-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#E10613]" />
                <h3 className="font-display text-base font-bold text-neutral-950">Master System Audit Trail</h3>
              </div>
              <span className="text-xs text-neutral-500">All CRM mutations across all roles</span>
            </div>
            <div className="divide-y divide-neutral-100 text-xs">
              {auditLogs.map((log) => (
                <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div>
                    <span className="font-mono font-semibold text-[#E10613]">{log.action}</span>
                    <span className="mx-2 text-neutral-300">·</span>
                    <span className="font-semibold text-neutral-900">{log.actorName}</span>
                    <span className="mx-1 text-neutral-400">({log.actorRole})</span>
                    <span className="ml-2 text-neutral-600">{log.details}</span>
                  </div>
                  <span className="font-mono text-[11px] text-neutral-400 tabular-nums">
                    {new Date(log.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
      {/* In-App Document Viewer Modal (Admin & Developer inspect all employee files without leaving app) */}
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
          aria-label="Confirm attachment deletion"
        >
          <div className="w-full max-w-md rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl space-y-4">
            <h3 className="font-display text-base font-bold text-neutral-950">Delete Uploaded Document?</h3>
            <p className="text-xs leading-relaxed text-neutral-600">
              Are you sure you want to permanently remove{' '}
              <span className="font-semibold text-neutral-950">"{pendingDeleteAtt.attachment.fileName}"</span>{' '}
              {pendingDeleteAtt.attachment.storageProvider === 'google_drive'
                ? 'from Google Drive and this task?'
                : 'from this task?'}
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
                {deleteAttBusy ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
