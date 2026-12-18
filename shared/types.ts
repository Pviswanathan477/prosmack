// Types shared between the API and the React client. Never put secrets here.
export type Role = 'developer' | 'admin' | 'employee';
export type TeamRole = 'member' | 'team_lead' | 'team_manager';
export type UserStatus = 'active' | 'suspended';

/** Employees whose team role is Team Lead or Team Manager. */
export function isTeamLead(u: { role: Role; teamRole: TeamRole }): boolean {
  return u.role === 'employee' && (u.teamRole === 'team_lead' || u.teamRole === 'team_manager');
}

/** Who can view the whole team's attendance and correct shift records: Admins, Developers, Team Leads/Managers. */
export function canEditAttendance(u: { role: Role; teamRole: TeamRole }): boolean {
  return u.role !== 'employee' || isTeamLead(u);
}

export interface PublicUser {
  id: string;
  loginId: string;
  name: string;
  email: string | null;
  role: Role;
  department: string;
  designation: string;
  teamRole: TeamRole;
  timezone: string;
  status: UserStatus;
  driveFolderId: string | null;
  mustChangePassword: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  activeTasks?: number;
}

export const ADMIN_FEATURES = {
  manageEmployees: 'Create & manage employee accounts',
  tasks: 'Assign / review / delete tasks',
  aiProjectSplit: 'AI Project Split',
  schedules: 'Weekly work schedules',
  attendance: 'Attendance calendar',
  reports: '12 PM daily reports',
  workReports: 'Review 5 PM daily work reports',
  analytics: 'Monthly analytics',
  exports: 'CSV / JSON exports',
  drive: 'Google Drive project files',
  newsroom: 'Intelligence Newsroom',
  copilot: 'Prosmack AI Copilot',
} as const;

export const EMPLOYEE_FEATURES = {
  tasks: 'My tasks',
  schedule: 'My weekly schedule',
  attendance: 'Shift login / logoff',
  reports: 'Daily progress reports',
  workReports: 'Daily work report (5 PM)',
  drive: 'Upload project files to Drive',
  newsroom: 'Intelligence Newsroom',
  copilot: 'Prosmack AI Copilot',
  aiTools: 'AI drafting tools',
} as const;

export type AdminFeature = keyof typeof ADMIN_FEATURES;
export type EmployeeFeature = keyof typeof EMPLOYEE_FEATURES;
export interface FeatureFlags {
  admin: Record<AdminFeature, boolean>;
  employee: Record<EmployeeFeature, boolean>;
}

export type TaskStatus = 'assigned' | 'in_progress' | 'submitted' | 'approved' | 'correction' | 'trashed';
export const ACTIVE_TASK_STATUSES: TaskStatus[] = ['assigned', 'in_progress', 'submitted', 'correction'];
export const MAX_ACTIVE_PROJECTS = 3;

export interface TaskFile {
  id: string; // Drive file id
  name: string;
  mimeType: string;
  size?: number;
  webViewLink?: string;
  path?: string;
  uploadedBy?: string;
  uploadedAt?: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  project: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  assigneeId: string;
  assigneeName?: string;
  createdBy: string | null;
  createdByName?: string;
  status: TaskStatus;
  progress: number;
  employeeNotes: string;
  feedback: string;
  dueDate: string | null;
  files: TaskFile[];
  source: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface ScheduleItem {
  id: string;
  userId: string;
  userName?: string;
  weekStart: string; // YYYY-MM-DD (Monday)
  day: number; // 0 = Mon … 5 = Sat
  title: string;
  notes: string;
  progress: number;
  source: string;
}

export type ShiftMode = 'office' | 'remote' | 'field';
export interface AttendanceRecord {
  id: string;
  userId: string;
  userName?: string;
  workDate: string;
  mode: ShiftMode;
  loginAt: string;
  logoffAt: string | null;
  durationMinutes: number | null;
  /** null = employee logged off; 'auto' = daily cut-off; 'admin' = ended by an Admin. */
  closedBy?: 'auto' | 'admin' | null;
  /** Set when an Admin or Team Lead corrected this record. */
  editedByName?: string | null;
  editedAt?: string | null;
}

export interface ShiftControls {
  loginEnabled: boolean;
  autoOff: boolean;
  cutoff: string; // HH:MM, 24-hour, each user's timezone
  cutoffLabel: string;
}

export interface DailyReport {
  id: string;
  userId: string;
  userName?: string;
  reportDate: string;
  updatedStatus: string;
  progress: number;
  description: string;
  notes: string;
  taskIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  kind: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export const NEWS_DESKS = ['tn_politics', 'india_politics', 'geopolitics', 'business', 'economy', 'technology', 'tn_govt'] as const;
/** The genre desks shown in the main News view (TN Govt has its own section). */
export const GENRE_DESKS = ['tn_politics', 'india_politics', 'geopolitics', 'business', 'economy', 'technology'] as const;
export type NewsDesk = (typeof NEWS_DESKS)[number];
export const DESK_LABELS: Record<NewsDesk, { en: string; ta: string }> = {
  tn_politics: { en: 'TN Politics', ta: 'தமிழக அரசியல்' },
  india_politics: { en: 'India Politics', ta: 'இந்திய அரசியல்' },
  geopolitics: { en: 'Geopolitics', ta: 'புவிசார் அரசியல்' },
  business: { en: 'Business', ta: 'வணிகம்' },
  economy: { en: 'Economy', ta: 'பொருளாதாரம்' },
  technology: { en: 'Technology', ta: 'தொழில்நுட்பம்' },
  tn_govt: { en: 'TN Govt · GOs & Announcements', ta: 'அரசு அறிவிப்புகள் · அரசாணைகள்' },
};
export type NewsLang = 'en' | 'ta';

export interface NewsArticle {
  id: string;
  desk: NewsDesk;
  lang: NewsLang;
  title: string;
  link: string;
  source: string;
  publishedAt: string;
  summary: string[];
  whyItMatters: string;
  businessOpportunity: string;
  implications: string;
  breaking: boolean;
  enriched: boolean;
}

export interface Briefing {
  id: string;
  slot: 'morning' | 'evening';
  lang: NewsLang;
  briefDate: string;
  content: string;
  createdAt: string;
}

// ── Calendar (holidays, birthdays, marked dates) ──────────────────────────
export type HolidayKind = 'weekend' | 'govt' | 'festival' | 'company';
export interface CalendarHoliday { date: string; name: string; kind: HolidayKind; source: string }
export interface CalendarBirthday { userId: string; name: string; date: string }
export type MarkKind = 'meeting' | 'project_alert' | 'reminder' | 'holiday';
export interface CalendarMark {
  id: string; date: string; title: string; kind: MarkKind; time: string | null; notes: string;
  visibility: 'everyone' | 'me'; createdBy: string; createdByName: string; mine: boolean;
}
export interface CalendarDay { date: string; holidays: CalendarHoliday[]; birthdays: CalendarBirthday[]; marks: CalendarMark[] }
export interface CalendarMonth {
  month: string; holidays: CalendarHoliday[]; birthdays: CalendarBirthday[]; marks: CalendarMark[];
  today: CalendarDay;
  /** false when the Tamil Nadu holiday list for this month's year hasn't been added yet. */
  tamilNaduListed: boolean;
}
export const MARK_LABEL: Record<MarkKind, string> = { meeting: 'Meeting', project_alert: 'Project alert', reminder: 'Reminder', holiday: 'Company holiday' };
