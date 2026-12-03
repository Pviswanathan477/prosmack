import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  CheckCheck,
  LogOut,
  Menu,
  Newspaper,
  Sparkles,
  X,
} from 'lucide-react';
import { AdminCrmPanel } from './components/AdminCrmPanel';
import { EmployeeCrmPanel } from './components/EmployeeCrmPanel';
import { GeminiAiDrawer } from './components/GeminiAiDrawer';
import { LoginPortals } from './components/LoginPortals';
import { NewsroomPanel } from './components/NewsroomPanel';
import { ProsmackLogo } from './components/ProsmackLogo';
import {
  apiRequest,
  connectRealtimeSocket,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/api';
import {
  CloudWorkspaceSnapshot,
  isFirestoreAuthReady,
  loadSnapshotFromFirestore,
  subscribeFirebaseUser,
  syncSnapshotToFirestore,
} from './lib/firebaseDb';
import {
  clearDriveMemoryState,
  getDriveAuthState,
  restoreDriveSession,
  setDrivePendingLocalCount,
  subscribeDriveAuth,
  syncPendingLocalAttachmentsToDrive,
} from './lib/googleDrive';
import { loadSealedCheckpoint, saveSealedCheckpoint } from './lib/workspaceCache';
import { collectPendingLocalAttachments } from './utils/driveHelpers';
import {
  AttendanceLog,
  AuditLogEntry,
  DailyProgressReport,
  DEFAULT_ROLE_CONTROLS,
  MonthlyAnalyticsSummary,
  NotificationItem,
  RoleControls,
  TaskItem,
  UserAccount,
  UserRole,
  WorkScheduleBlock,
} from './types';

type ActivePanel = 'crm' | 'newsroom';

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [activePanel, setActivePanel] = useState<ActivePanel>('crm');
  const lastCloudSyncedSavedAtRef = useRef<number>(-1);
  const hasReconciledCloudRef = useRef<boolean>(false);
  const cloudSyncChainRef = useRef<Promise<void>>(Promise.resolve());
  const [driveConnected, setDriveConnected] = useState<boolean>(() => getDriveAuthState().connected);

  // Office CRM state
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [workSchedules, setWorkSchedules] = useState<WorkScheduleBlock[]>([]);
  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([]);
  const [dailyReports, setDailyReports] = useState<DailyProgressReport[]>([]);
  const [analytics, setAnalytics] = useState<MonthlyAnalyticsSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [devStats, setDevStats] = useState<Record<string, number> | null>(null);
  const [roleControls, setRoleControls] = useState<RoleControls>(DEFAULT_ROLE_CONTROLS);
  const [newsRefreshTick, setNewsRefreshTick] = useState(0);

  // Real-time notifications, collapsible sidebar & Gemini AI assistant state
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  // Feedback toast
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Restore HttpOnly session + hydrate cold serverless instances atomically in one request
  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      try {
        const cached = await loadSealedCheckpoint();
        const meRes = await apiRequest<{
          authenticated?: boolean;
          user: UserAccount | null;
          token?: string;
          savedAt?: number;
          sealedCheckpoint?: string;
        }>('/api/auth/session', {
          method: 'POST',
          body: JSON.stringify({
            sealedCheckpoint: cached?.checkpoint,
          }),
        });
        if (!cancelled && meRes?.authenticated && meRes.user) {
          const activeTok = meRes.token || getAuthToken() || 'cookie-session';
          setAuthToken(activeTok);
          setToken(activeTok);
          setCurrentUser(meRes.user);
        } else if (!cancelled) {
          setAuthToken(null);
        }
      } catch {
        // Not signed in yet — show login screen cleanly
      } finally {
        if (!cancelled) {
          setRestoringSession(false);
        }
      }
    };
    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const syncWithFirestoreIfReady = useCallback(
    async (
      serverSavedAt: number,
      serverHasRuntimeWrites: boolean,
      currentTasksCount: number,
      onServerRestored?: () => Promise<void>
    ) => {
      if (
        !currentUser ||
        (currentUser.role !== UserRole.DEVELOPER && currentUser.role !== UserRole.ADMIN) ||
        !isFirestoreAuthReady()
      ) {
        return;
      }

      const runSync = async () => {
        try {
          let cloudData: CloudWorkspaceSnapshot | null = null;
          if (!hasReconciledCloudRef.current) {
            cloudData = await loadSnapshotFromFirestore();
            hasReconciledCloudRef.current = true;
            const shouldRestoreFromCloud =
              Boolean(cloudData && cloudData.users.length > 0) &&
              (serverSavedAt <= 1 ||
                cloudData!.savedAt > serverSavedAt ||
                (!serverHasRuntimeWrites && cloudData!.tasks.length > currentTasksCount));
            if (shouldRestoreFromCloud && cloudData) {
              const forceRestore =
                !serverHasRuntimeWrites && cloudData.tasks.length > currentTasksCount;
              const restoreRes = await apiRequest<{
                restored: boolean;
                savedAt: number;
                sealedCheckpoint?: string;
              }>('/api/workspace/restore-from-cloud', {
                method: 'POST',
                body: JSON.stringify({
                  ...cloudData,
                  force: forceRestore,
                }),
              });
              if (restoreRes.sealedCheckpoint) {
                await saveSealedCheckpoint(restoreRes.sealedCheckpoint, restoreRes.savedAt);
              }
              lastCloudSyncedSavedAtRef.current = restoreRes.savedAt;
              if (restoreRes.restored && onServerRestored) {
                await onServerRestored();
              }
              return;
            }
            if (cloudData && serverSavedAt === cloudData.savedAt) {
              lastCloudSyncedSavedAtRef.current = serverSavedAt;
            }
          }

          if (
            hasReconciledCloudRef.current &&
            serverSavedAt !== lastCloudSyncedSavedAtRef.current &&
            (!cloudData || serverSavedAt > cloudData.savedAt)
          ) {
            const snapshot = await apiRequest<CloudWorkspaceSnapshot>('/api/workspace/cloud-snapshot');
            await syncSnapshotToFirestore(snapshot);
            lastCloudSyncedSavedAtRef.current = snapshot.savedAt;
          }
        } catch (err) {
          console.warn('Firestore background sync deferred:', err instanceof Error ? err.message : err);
        }
      };

      const next = cloudSyncChainRef.current.then(runSync, runSync);
      cloudSyncChainRef.current = next;
      await next;
    },
    [currentUser]
  );

  const loadWorkspaceData = useCallback(async () => {
    if (!currentUser) return;
    try {
      const cached = await loadSealedCheckpoint();
      const data = await apiRequest<{
        users: UserAccount[];
        tasks: TaskItem[];
        attendanceLogs: AttendanceLog[];
        reports: DailyProgressReport[];
        notifications: NotificationItem[];
        roleControls: RoleControls;
        schedules: WorkScheduleBlock[];
        analytics?: MonthlyAnalyticsSummary;
        auditLogs?: AuditLogEntry[];
        stats?: Record<string, number>;
        savedAt?: number;
        hasServerCrmWrites?: boolean;
        sealedCheckpoint?: string;
      }>('/api/workspace/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          sealedCheckpoint: cached?.checkpoint,
        }),
      });

      setUsers(data.users || []);
      setTasks(data.tasks || []);
      setAttendanceLogs(data.attendanceLogs || []);
      setDailyReports(data.reports || []);
      setNotifications(data.notifications || []);
      if (data.roleControls) setRoleControls(data.roleControls);
      setWorkSchedules(data.schedules || []);

      const updatedSelf = (data.users || []).find((u) => u.id === currentUser.id);
      if (
        updatedSelf &&
        (updatedSelf.name !== currentUser.name ||
          updatedSelf.email !== currentUser.email ||
          updatedSelf.role !== currentUser.role ||
          updatedSelf.department !== currentUser.department ||
          updatedSelf.designation !== currentUser.designation)
      ) {
        setCurrentUser(updatedSelf);
      }

      if (data.analytics) {
        setAnalytics(data.analytics);
      }

      if (data.auditLogs) {
        setAuditLogs(data.auditLogs);
      }
      if (data.stats) {
        setDevStats(data.stats);
      }

      if (data.sealedCheckpoint && typeof data.savedAt === 'number') {
        await saveSealedCheckpoint(data.sealedCheckpoint, data.savedAt);
      }

      if (typeof data.savedAt === 'number') {
        await syncWithFirestoreIfReady(
          data.savedAt,
          Boolean(data.hasServerCrmWrites),
          (data.tasks || []).length,
          async () => {
            const latestCached = await loadSealedCheckpoint();
            const refreshed = await apiRequest<{
              users: UserAccount[];
              tasks: TaskItem[];
              attendanceLogs: AttendanceLog[];
              reports: DailyProgressReport[];
              notifications: NotificationItem[];
              roleControls: RoleControls;
              schedules: WorkScheduleBlock[];
              analytics?: MonthlyAnalyticsSummary;
              auditLogs?: AuditLogEntry[];
              stats?: Record<string, number>;
              savedAt?: number;
              sealedCheckpoint?: string;
            }>('/api/workspace/bootstrap', {
              method: 'POST',
              body: JSON.stringify({
                sealedCheckpoint: latestCached?.checkpoint,
              }),
            });
            setUsers(refreshed.users || []);
            setTasks(refreshed.tasks || []);
            setAttendanceLogs(refreshed.attendanceLogs || []);
            setDailyReports(refreshed.reports || []);
            setNotifications(refreshed.notifications || []);
            if (refreshed.roleControls) setRoleControls(refreshed.roleControls);
            setWorkSchedules(refreshed.schedules || []);
            if (refreshed.analytics) setAnalytics(refreshed.analytics);
            if (refreshed.auditLogs) setAuditLogs(refreshed.auditLogs);
            if (refreshed.stats) setDevStats(refreshed.stats);
            if (refreshed.sealedCheckpoint && typeof refreshed.savedAt === 'number') {
              await saveSealedCheckpoint(refreshed.sealedCheckpoint, refreshed.savedAt);
            }
          }
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to sync workspace data.', 'error');
    }
  }, [currentUser, showToast, syncWithFirestoreIfReady]);

  // Whenever Google / Firebase Auth connects while signed in, reconcile with Firestore immediately
  useEffect(() => {
    return subscribeFirebaseUser((fbUser) => {
      if (fbUser && fbUser.emailVerified && currentUser) {
        hasReconciledCloudRef.current = false;
        void loadWorkspaceData();
      }
    });
  }, [currentUser, loadWorkspaceData]);

  useEffect(() => {
    return subscribeDriveAuth((state) => {
      setDriveConnected(state.connected);
    });
  }, []);

  useEffect(() => {
    if (!currentUser || !token) return;
    void restoreDriveSession();
  }, [currentUser, token]);

  const pendingLocalAttachments = useMemo(
    () => collectPendingLocalAttachments(tasks, currentUser),
    [tasks, currentUser]
  );

  useEffect(() => {
    setDrivePendingLocalCount(pendingLocalAttachments.length);
  }, [pendingLocalAttachments.length]);

  useEffect(() => {
    if (!currentUser || !token || !driveConnected || pendingLocalAttachments.length === 0) {
      return;
    }
    let cancelled = false;
    void syncPendingLocalAttachmentsToDrive(pendingLocalAttachments, loadWorkspaceData).then(
      (result) => {
        if (cancelled) return;
        if (result.movedCount > 0) {
          showToast(
            result.movedCount === 1
              ? 'Moved 1 locally uploaded file into Google Drive storage.'
              : `Moved ${result.movedCount} locally uploaded files into Google Drive storage.`
          );
        } else if (result.errorMessage) {
          showToast(result.errorMessage, 'error');
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [currentUser, token, driveConnected, pendingLocalAttachments, loadWorkspaceData, showToast]);

  useEffect(() => {
    if (!currentUser || !token) return;
    loadWorkspaceData();

    const disconnect = connectRealtimeSocket(token, (event) => {
      if (event.type === 'notification:created') {
        const incoming = event.payload as NotificationItem;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === incoming.id)) return prev;
          return [incoming, ...prev];
        });
        showToast(`${incoming.title}: ${incoming.message}`);
      } else if (event.type === 'controls:updated') {
        const payload = event.payload as { roleControls?: RoleControls };
        if (payload?.roleControls) {
          setRoleControls(payload.roleControls);
        }
      } else if (event.type === 'news:updated') {
        setNewsRefreshTick((tick) => tick + 1);
      } else if (
        event.type === 'task:created' ||
        event.type === 'task:updated' ||
        event.type === 'attendance:updated' ||
        event.type === 'report:created' ||
        event.type === 'users:updated' ||
        event.type === 'schedule:updated'
      ) {
        loadWorkspaceData();
      }
    });

    const checkNoonReminder = () => {
      if (currentUser.role !== UserRole.EMPLOYEE) return;
      apiRequest<{ alertedNow?: boolean }>('/api/alerts/check-noon', {
        method: 'POST',
        body: JSON.stringify({ tzOffsetMinutes: new Date().getTimezoneOffset() }),
      })
        .then((res) => {
          if (res?.alertedNow) {
            loadWorkspaceData();
          }
        })
        .catch(() => {
          // Non-fatal periodic check
        });
    };

    checkNoonReminder();
    const noonTimer = setInterval(checkNoonReminder, 60_000);

    return () => {
      clearInterval(noonTimer);
      disconnect();
    };
  }, [currentUser, token, loadWorkspaceData, showToast]);

  const handleAuthenticated = (newToken: string, user: UserAccount) => {
    setAuthToken(newToken);
    setToken(newToken);
    setCurrentUser(user);
    setSessionNotice(null);
    setActivePanel('crm');
  };

  const handleLogout = useCallback(() => {
    void fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    }).catch(() => {
      // Ignore network errors on logout
    });
    hasReconciledCloudRef.current = false;
    lastCloudSyncedSavedAtRef.current = -1;
    clearDriveMemoryState();
    setAuthToken(null);
    setToken(null);
    setCurrentUser(null);
    setNotifOpen(false);
    setAiOpen(false);
    setUsers([]);
    setTasks([]);
    setWorkSchedules([]);
    setNotifications([]);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      setSessionNotice(reason);
      handleLogout();
    });
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  const unreadCount = useMemo(() => {
    if (!currentUser) return 0;
    return notifications.filter((n) => !n.readBy.includes(currentUser.id)).length;
  }, [notifications, currentUser]);

  const handleMarkAllRead = async () => {
    if (!currentUser) return;
    try {
      await apiRequest('/api/notifications/read-all', { method: 'PATCH' });
      setNotifications((prev) =>
        prev.map((n) => (n.readBy.includes(currentUser.id) ? n : { ...n, readBy: [...n.readBy, currentUser.id] }))
      );
    } catch {
      // Ignore silent failure
    }
  };

  if (restoringSession) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] flex flex-col items-center justify-center gap-4 px-6">
        <ProsmackLogo size="md" />
        <p className="text-xs font-medium text-neutral-500">Restoring your Prosmack workspace...</p>
      </div>
    );
  }

  if (!currentUser || !token) {
    return <LoginPortals onAuthenticated={handleAuthenticated} sessionNotice={sessionNotice} />;
  }

  const canAccessNewsroom =
    currentUser.role === UserRole.DEVELOPER ||
    (currentUser.role === UserRole.ADMIN
      ? roleControls.admin.canAccessNewsroom
      : roleControls.employee.canAccessNewsroom);

  const effectivePanel: ActivePanel = activePanel === 'newsroom' && !canAccessNewsroom ? 'crm' : activePanel;

  const roleTitle =
    currentUser.role === UserRole.DEVELOPER
      ? 'Master Controller'
      : currentUser.role === UserRole.ADMIN
        ? 'Admin Operations'
        : 'Employee Desk';

  const nameParts = String(currentUser.name || 'P').trim().split(/\s+/);
  const userInitials = (nameParts[0]?.[0] || 'P') + (nameParts[1]?.[0] || '');

  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-neutral-950 flex">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-neutral-950/35 backdrop-blur-xs md:hidden"
        />
      )}

      {/* Collapsible Left Sidebar Panel (Desktop & Mobile) */}
      <aside
        aria-label="Workspace Sidebar"
        aria-hidden={!sidebarOpen}
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-neutral-200/80 bg-white transition-transform duration-200 ease-out ${
          sidebarOpen ? 'translate-x-0 shadow-xl md:shadow-none' : '-translate-x-full pointer-events-none'
        }`}
      >
        {/* Sidebar Brand Header */}
        <div className="flex h-16 items-center justify-between gap-2 border-b border-neutral-100 px-5">
          <ProsmackLogo size="sm" />
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar menu"
            title="Close sidebar"
            className="md:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200/80 bg-white text-neutral-600 hover:border-neutral-900 hover:text-neutral-950 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2 Primary Panels Navigation */}
        <nav aria-label="Primary Workspace Panels" className="flex-1 space-y-1.5 px-3.5 py-6">
          <p className="px-3 pb-2 text-[11px] font-semibold text-neutral-400">Workspace</p>
          <button
            type="button"
            onClick={() => {
              setActivePanel('crm');
              if (typeof window !== 'undefined' && window.innerWidth < 768) {
                setSidebarOpen(false);
              }
            }}
            className={`group flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all cursor-pointer ${
              effectivePanel === 'crm'
                ? 'bg-neutral-950 text-white shadow-[0_2px_8px_rgba(10,10,14,0.14)]'
                : 'text-neutral-600 hover:bg-neutral-100/80 hover:text-neutral-950'
            }`}
          >
            <Briefcase
              className={`h-4 w-4 shrink-0 transition-colors ${
                effectivePanel === 'crm' ? 'text-[#FF3B47]' : 'text-neutral-400 group-hover:text-neutral-700'
              }`}
            />
            <span className="truncate">Office CRM</span>
          </button>

          {canAccessNewsroom && (
            <button
              type="button"
              onClick={() => {
                setActivePanel('newsroom');
                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                  setSidebarOpen(false);
                }
              }}
              className={`group flex w-full min-h-[44px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all cursor-pointer ${
                effectivePanel === 'newsroom'
                  ? 'bg-neutral-950 text-white shadow-[0_2px_8px_rgba(10,10,14,0.14)]'
                  : 'text-neutral-600 hover:bg-neutral-100/80 hover:text-neutral-950'
              }`}
            >
              <Newspaper
                className={`h-4 w-4 shrink-0 transition-colors ${
                  effectivePanel === 'newsroom' ? 'text-[#FF3B47]' : 'text-neutral-400 group-hover:text-neutral-700'
                }`}
              />
              <span className="truncate">Newsroom Intel</span>
            </button>
          )}
        </nav>

        {/* User Profile Footer */}
        <div className="border-t border-neutral-100 p-4">
          <div className="rounded-2xl border border-neutral-200/80 bg-[#F8F8FA] p-3.5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-neutral-950 font-display text-xs font-bold text-white uppercase">
                {userInitials}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-neutral-950 truncate">{currentUser.name}</p>
                <p className="text-[11px] font-semibold text-[#E10613] truncate">{roleTitle}</p>
              </div>
            </div>
            <p className="mt-2 text-[11px] text-neutral-500 truncate">{currentUser.email}</p>
            <button
              type="button"
              onClick={handleLogout}
              className="mt-3 inline-flex w-full min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-[padding] duration-200 ease-out ${
          sidebarOpen ? 'md:pl-64' : 'md:pl-0'
        }`}
      >
        {/* Top Workspace Header — Clean 3-Zone Contract */}
        <header className="sticky top-0 z-20 border-b border-neutral-200/80 bg-white/90 backdrop-blur-md">
          <div className="mx-auto flex h-14 sm:h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
            {/* Left Zone: 3-Line Menu Toggle + Contextual Breadcrumb */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setSidebarOpen((open) => !open)}
                aria-label={sidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
                aria-expanded={sidebarOpen}
                title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200/90 bg-white text-neutral-700 hover:border-neutral-900 hover:text-neutral-950 transition-colors cursor-pointer"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className={`${sidebarOpen ? 'md:hidden' : 'flex'} shrink-0 items-center`}>
                <ProsmackLogo size="sm" />
              </div>

              <div className="hidden md:flex items-center gap-2 text-xs text-neutral-500 truncate">
                {!sidebarOpen && (
                  <span aria-hidden="true" className="text-neutral-300">|</span>
                )}
                <span className="font-display font-bold text-neutral-950">
                  {effectivePanel === 'crm' ? 'Office CRM' : 'Prosmack Intelligence'}
                </span>
                <span aria-hidden="true" className="text-neutral-300">/</span>
                <span className="truncate font-medium text-neutral-600">{roleTitle}</span>
                <span aria-hidden="true" className="text-neutral-300">·</span>
                <span className="font-mono text-[11px] text-neutral-400 tabular-nums whitespace-nowrap">
                  {todayFormatted}
                </span>
              </div>
            </div>

            {/* Right Zone: Prosmack AI, Notifications & Quick Sign Out (Mobile) */}
            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setAiOpen(true)}
                aria-label="Open Prosmack AI Assistant"
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#E10613]/25 bg-[#FEF2F2] px-3.5 text-xs font-semibold text-[#C80511] hover:bg-[#E10613] hover:text-white hover:border-[#E10613] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Prosmack AI</span>
              </button>

              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                aria-label={`Open notifications (${unreadCount} unread)`}
                className="relative inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-neutral-200/90 bg-white px-2.5 text-neutral-700 hover:border-neutral-900 hover:text-neutral-950 transition-colors cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="ml-1.5 font-mono text-xs font-bold text-[#E10613] tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={handleLogout}
                aria-label="Sign out"
                className="md:hidden inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl border border-neutral-200 bg-white text-neutral-700 hover:text-[#E10613] cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace Content */}
        <main className="flex-1 mx-auto w-full max-w-7xl px-4 py-6 pb-24 sm:px-6 lg:px-8 md:py-8 md:pb-12">
          {effectivePanel === 'crm' ? (
            currentUser.role === UserRole.EMPLOYEE ? (
              <EmployeeCrmPanel
                currentUser={currentUser}
                tasks={tasks}
                workSchedules={workSchedules}
                attendanceLogs={attendanceLogs}
                dailyReports={dailyReports}
                employeeControls={roleControls.employee}
                onRefresh={loadWorkspaceData}
                onToast={showToast}
              />
            ) : (
              <AdminCrmPanel
                currentUser={currentUser}
                users={users}
                tasks={tasks}
                workSchedules={workSchedules}
                attendanceLogs={attendanceLogs}
                dailyReports={dailyReports}
                analytics={analytics}
                auditLogs={auditLogs}
                devStats={devStats}
                roleControls={roleControls}
                onControlsChange={setRoleControls}
                onRefresh={loadWorkspaceData}
                onToast={showToast}
              />
            )
          ) : (
            <NewsroomPanel onToast={showToast} refreshTick={newsRefreshTick} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (Compact 60px -> Total Sticky <= 14% of Mobile Viewport) */}
      <nav
        aria-label="Mobile Panel Navigation"
        className={`md:hidden fixed bottom-0 left-0 right-0 z-30 grid h-15 ${canAccessNewsroom ? 'grid-cols-3' : 'grid-cols-2'} border-t border-neutral-200/90 bg-white/95 backdrop-blur-md pb-safe`}
      >
        <button
          type="button"
          onClick={() => setActivePanel('crm')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
            effectivePanel === 'crm' ? 'text-[#E10613]' : 'text-neutral-500'
          }`}
        >
          <Briefcase className="h-5 w-5" />
          <span>Office CRM</span>
        </button>

        {canAccessNewsroom && (
          <button
            type="button"
            onClick={() => setActivePanel('newsroom')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold cursor-pointer ${
              effectivePanel === 'newsroom' ? 'text-[#E10613]' : 'text-neutral-500'
            }`}
          >
            <Newspaper className="h-5 w-5" />
            <span>Newsroom</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setNotifOpen(true)}
          className="flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-neutral-500 cursor-pointer"
        >
          <Bell className={`h-5 w-5 ${unreadCount > 0 ? 'text-[#E10613]' : ''}`} />
          <span>Alerts ({unreadCount})</span>
        </button>
      </nav>

      {/* Real-Time Notifications Slide-Over Drawer */}
      {notifOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-neutral-950/35 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Real-Time Notifications"
        >
          <div className="animate-slide-in-right flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-neutral-200/80 px-5 py-4">
              <div>
                <h2 className="font-display text-base font-bold text-neutral-950">Notifications</h2>
                <p className="text-xs text-neutral-500">Task updates, reviews, 12 PM reports &amp; breaking news</p>
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 px-2.5 py-1.5 text-xs font-semibold text-neutral-700 hover:border-[#E10613] hover:text-[#E10613] cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    <span>Mark Read</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  aria-label="Close notifications"
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-950 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-neutral-100 px-5">
              {notifications.length === 0 ? (
                <p className="py-10 text-center text-xs text-neutral-500">No notifications yet.</p>
              ) : (
                notifications.map((n) => {
                  const isUnread = !n.readBy.includes(currentUser.id);
                  return (
                    <div key={n.id} className="py-4">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className={`font-semibold ${isUnread ? 'text-[#E10613]' : 'text-neutral-900'}`}>
                          {n.title}
                        </span>
                        <span className="font-mono text-[11px] text-neutral-400 tabular-nums">
                          {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-neutral-600">{n.message}</p>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Subtle Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`animate-fade-in-up fixed bottom-20 right-4 z-50 max-w-sm rounded-xl border px-4 py-3 text-xs font-medium shadow-lg md:bottom-5 ${
            toast.tone === 'error'
              ? 'border-[#E10613] bg-[#FEF2F2] text-[#B5000E]'
              : 'border-neutral-900 bg-neutral-950 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}

      {/* Prosmack Gemini AI Slide-Over Drawer */}
      <GeminiAiDrawer
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        currentUser={currentUser}
        activePanel={effectivePanel}
      />
    </div>
  );
}
