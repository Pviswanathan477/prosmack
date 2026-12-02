export enum UserRole {
  DEVELOPER = 'developer',
  ADMIN = 'admin',
  EMPLOYEE = 'employee',
}

export enum TaskStatus {
  ASSIGNED = 'assigned',
  IN_PROGRESS = 'in_progress',
  SUBMITTED = 'submitted',
  CORRECTION_REQUESTED = 'correction_requested',
  RESUBMITTED = 'resubmitted',
  APPROVED = 'approved',
  TRASHED = 'trashed',
}

export enum ReviewDecision {
  APPROVED = 'approved',
  CORRECTION = 'correction',
  TRASH = 'trash',
}

export enum NewsCategory {
  TAMIL_NADU = 'TN Politics',
  POLITICS = 'India Politics',
  INTERNATIONAL = 'Geopolitics',
  BUSINESS = 'Business',
  ECONOMY = 'Economy',
  TECHNOLOGY = 'Technology',
}

export type NewsLanguage = 'en' | 'ta';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  designation: string;
  active: boolean;
  createdAt: string;
  driveFolderId?: string;
  driveFolderName?: string;
  driveFolderUrl?: string;
}

export interface AdminControlSettings {
  canAssignTasks: boolean;
  canReviewProjects: boolean;
  canDeleteProjects: boolean;
  canManageEmployees: boolean;
  canExportReports: boolean;
  canAccessNewsroom: boolean;
}

export interface EmployeeControlSettings {
  canClockAttendance: boolean;
  canUpdateTaskProgress: boolean;
  canUploadAttachments: boolean;
  canSubmitDailyReports: boolean;
  canAccessNewsroom: boolean;
}

export interface RoleControls {
  admin: AdminControlSettings;
  employee: EmployeeControlSettings;
}

export const DEFAULT_ROLE_CONTROLS: RoleControls = {
  admin: {
    canAssignTasks: true,
    canReviewProjects: true,
    canDeleteProjects: true,
    canManageEmployees: true,
    canExportReports: true,
    canAccessNewsroom: true,
  },
  employee: {
    canClockAttendance: true,
    canUpdateTaskProgress: true,
    canUploadAttachments: true,
    canSubmitDailyReports: true,
    canAccessNewsroom: true,
  },
};

export interface TaskAttachment {
  id: string;
  fileName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  isImage: boolean;
  storageProvider?: 'google_drive' | 'local';
  driveFileId?: string;
  driveFolderId?: string;
  driveProjectFolder?: string;
  driveDateFolder?: string;
  driveWebViewLink?: string;
  driveParentPath?: string;
}

export interface TaskHistoryEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  note?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  description: string;
  clientOrProject: string;
  priority: 'high' | 'medium' | 'low';
  assignedToId: string;
  assignedToName: string;
  assignedById: string;
  assignedByName: string;
  assignedAt: string;
  dueDate: string;
  startedAt?: string;
  submittedAt?: string;
  completedAt?: string;
  progressPercent: number;
  status: TaskStatus;
  reviewDecision?: ReviewDecision;
  reviewFeedback?: string;
  latestEmployeeNote?: string;
  attachments: TaskAttachment[];
  history: TaskHistoryEntry[];
}

export interface AttendanceLog {
  id: string;
  userId: string;
  userName: string;
  date: string; // YYYY-MM-DD
  loginTime: string;
  logoffTime?: string;
  durationMinutes: number;
  status: 'active' | 'completed';
  workMode: 'office' | 'remote' | 'field';
}

export interface DailyProgressReport {
  id: string;
  userId: string;
  userName: string;
  date: string; // YYYY-MM-DD
  submittedAt: string;
  updatedStatus: string;
  overallProgressPercent: number;
  briefDescription: string;
  additionalNotes: string;
  relatedTaskIds: string[];
  afterNoonSlot: boolean;
}

export type WorkScheduleStatus = 'scheduled' | 'in_progress' | 'completed' | 'blocked';

export interface WorkScheduleBlock {
  id: string;
  userId: string;
  userName: string;
  userDesignation: string;
  userDepartment: string;
  taskId?: string;
  taskTitle: string;
  clientOrProject: string;
  date: string; // YYYY-MM-DD (scheduled day within the week)
  weekStart?: string; // Monday YYYY-MM-DD
  weekEnd?: string; // Saturday YYYY-MM-DD
  dayOfWeek?: string; // Monday .. Saturday
  startTime: string; // Legacy optional HH:MM (empty for week-based schedules)
  endTime: string; // Legacy optional HH:MM (empty for week-based schedules)
  durationMinutes: number;
  priority: 'high' | 'medium' | 'low';
  status: WorkScheduleStatus;
  progressPercent: number;
  notes: string;
  aiGenerated: boolean;
  aiRationale?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface NotificationItem {
  id: string;
  type:
    | 'task_assigned'
    | 'task_progress'
    | 'task_submitted'
    | 'task_reviewed'
    | 'daily_report'
    | 'breaking_news'
    | 'schedule_updated'
    | 'noon_report_reminder'
    | 'employee_available';
  title: string;
  message: string;
  targetRoles: UserRole[];
  targetUserId?: string;
  targetUserIds?: string[];
  relatedId?: string;
  createdAt: string;
  readBy: string[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  resource: string;
  details: string;
}

export interface NewsArticle {
  id: string;
  category: NewsCategory;
  language: NewsLanguage;
  headline: string;
  source: string;
  publishedAt: string;
  threeLineSummary: string[];
  whyItMatters: string;
  businessOpportunity: string;
  politicalOrIndustryImplications: string;
  originalUrl: string;
  isBreaking: boolean;
  tags: string[];
  aiGenerated?: boolean;
}

export interface KeywordAlert {
  id: string;
  keyword: string;
  entityType: 'politician' | 'party' | 'company' | 'industry';
  createdBy: string;
  createdAt: string;
}

export interface ResearchFolder {
  id: string;
  name: string;
  description: string;
  ownerId: string;
  createdAt: string;
}

export interface SavedArticleRecord {
  id: string;
  articleId: string;
  folderId: string;
  ownerId: string;
  savedAt: string;
  offlineSnapshot: NewsArticle;
}

export interface DailyBriefing {
  id: string;
  slot: 'morning_7am' | 'evening_7pm';
  date: string;
  language: NewsLanguage;
  title: string;
  executiveOverview: string;
  topTakeaways: string[];
  opportunityRadar: string;
  generatedAt: string;
}

export interface EmployeePerformanceMetric {
  userId: string;
  userName: string;
  department: string;
  totalAssigned: number;
  approvedCount: number;
  correctionCount: number;
  trashedCount: number;
  inProgressCount: number;
  avgCompletionHours: number;
  avgCompletionDays: number;
  avgProgressPercent: number;
  totalLoggedHours: number;
  onTimeRatePercent: number;
}

export interface MonthlyAnalyticsSummary {
  monthLabel: string;
  totalTasks: number;
  approvedTasks: number;
  correctionTasks: number;
  trashedTasks: number;
  pendingReviewTasks: number;
  avgCompletionHours: number;
  avgCompletionDays: number;
  employeePerformance: EmployeePerformanceMetric[];
  weeklyThroughput: { week: string; assigned: number; approved: number; corrections: number }[];
}
