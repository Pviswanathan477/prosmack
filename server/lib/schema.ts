import { createHash } from 'node:crypto';
import { db } from './db.js';
import { hashPassword } from './password.js';
import { ADMIN_FEATURES, EMPLOYEE_FEATURES, type FeatureFlags } from '../../shared/types.js';

export const SCHEMA_SQL = /* sql */ `
create extension if not exists pgcrypto;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  login_id text not null unique,
  name text not null,
  email text,
  role text not null check (role in ('developer','admin','employee')),
  department text not null default '',
  designation text not null default '',
  team_role text not null default 'member' check (team_role in ('member','team_lead','team_manager')),
  timezone text not null default 'Asia/Kolkata',
  status text not null default 'active' check (status in ('active','suspended')),
  password_hash text not null,
  session_version integer not null default 1,
  must_change_password boolean not null default false,
  drive_folder_id text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table if not exists tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  project text not null default '',
  priority text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  assignee_id uuid not null references users(id) on delete cascade,
  created_by uuid references users(id) on delete set null,
  status text not null default 'assigned' check (status in ('assigned','in_progress','submitted','approved','correction','trashed')),
  progress integer not null default 0 check (progress between 0 and 100),
  employee_notes text not null default '',
  feedback text not null default '',
  due_date date,
  files jsonb not null default '[]'::jsonb,
  source text not null default 'manual',
  batch_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references users(id) on delete set null
);
create index if not exists tasks_assignee_status_idx on tasks (assignee_id, status);
create index if not exists tasks_created_idx on tasks (created_at desc);

create table if not exists task_events (
  id bigserial primary key,
  task_id uuid not null references tasks(id) on delete cascade,
  actor_id uuid references users(id) on delete set null,
  action text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists task_events_task_idx on task_events (task_id, created_at);

create table if not exists schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  week_start date not null,
  day smallint not null check (day between 0 and 5),
  title text not null,
  notes text not null default '',
  progress integer not null default 0 check (progress between 0 and 100),
  source text not null default 'manual',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists schedules_user_week_idx on schedules (user_id, week_start);

-- Resumable uploads into the company Google Drive (the upload URL is never trusted from the client).
create table if not exists drive_uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  upload_url text not null,
  size bigint not null,
  name text not null,
  path text not null,
  task_id uuid,
  file_id text,
  created_at timestamptz not null default now()
);
create index if not exists drive_uploads_created_idx on drive_uploads (created_at);

create table if not exists attendance (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  work_date date not null,
  mode text not null check (mode in ('office','remote','field')),
  login_at timestamptz not null default now(),
  logoff_at timestamptz,
  duration_minutes integer
);
create index if not exists attendance_user_date_idx on attendance (user_id, work_date);
create unique index if not exists attendance_one_open_shift on attendance (user_id) where logoff_at is null;
-- How a shift ended: null = employee logged off, 'auto' = daily cut-off, 'admin' = ended by an Admin.
alter table attendance add column if not exists closed_by text;
-- Last manual correction by an Admin / Team Lead (null = never edited).
alter table attendance add column if not exists edited_by uuid references users(id) on delete set null;
alter table attendance add column if not exists edited_at timestamptz;

create table if not exists reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  report_date date not null,
  updated_status text not null default '',
  progress integer not null default 0 check (progress between 0 and 100),
  description text not null default '',
  notes text not null default '',
  task_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, report_date)
);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  body text not null default '',
  kind text not null default 'info',
  link text,
  dedupe_key text unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);

create table if not exists audit_logs (
  id bigserial primary key,
  actor_id uuid,
  actor_login text,
  action text not null,
  target text,
  meta jsonb not null default '{}'::jsonb,
  ip text,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on audit_logs (created_at desc);
create index if not exists audit_logs_action_idx on audit_logs (action, created_at desc);

create table if not exists news_articles (
  id text primary key,
  desk text not null,
  lang text not null,
  title text not null,
  link text not null,
  source text not null default '',
  published_at timestamptz not null,
  summary jsonb not null default '[]'::jsonb,
  why_it_matters text not null default '',
  business_opportunity text not null default '',
  implications text not null default '',
  breaking boolean not null default false,
  enriched boolean not null default false,
  fetched_at timestamptz not null default now()
);
create index if not exists news_articles_desk_idx on news_articles (lang, desk, published_at desc);

create table if not exists news_meta (
  key text primary key,
  fetched_at timestamptz not null default now()
);

create table if not exists briefings (
  id text primary key,
  slot text not null check (slot in ('morning','evening')),
  lang text not null,
  brief_date date not null,
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists keyword_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  keyword text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists keyword_alerts_unique on keyword_alerts (user_id, lower(keyword));

create table if not exists research_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);

create table if not exists saved_articles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  folder_id uuid references research_folders(id) on delete set null,
  article_id text not null,
  article jsonb not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  unique (user_id, article_id)
);

-- 5 PM daily work reports (Mon–Sat). One report per employee per day, one item per project.
create table if not exists work_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  report_date date not null,
  summary text not null default '',
  hours numeric(4,1),
  blockers text not null default '',
  tomorrow text not null default '',
  late boolean not null default false,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, report_date)
);
create index if not exists work_reports_date_idx on work_reports (report_date);

create table if not exists work_report_items (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references work_reports(id) on delete cascade,
  project text not null,
  task_id uuid references tasks(id) on delete set null,
  description text not null default '',
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  feedback text not null default '',
  reviewed_by uuid references users(id) on delete set null,
  reviewed_at timestamptz,
  position integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists work_report_items_report_idx on work_report_items (report_id, position);

-- Files wait here (bytea) until the item is approved; then they are moved to Google Drive and the bytes deleted.
create table if not exists work_report_files (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references work_report_items(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  name text not null,
  mime_type text not null default 'application/octet-stream',
  size integer not null,
  data bytea,
  status text not null default 'staged' check (status in ('staged','in_drive')),
  drive_file_id text,
  drive_link text,
  drive_path text,
  created_at timestamptz not null default now(),
  moved_at timestamptz
);
create index if not exists work_report_files_item_idx on work_report_files (item_id);

-- Upcoming projects: drafts with only a name and a company, no employee. Nothing goes to
-- Google Drive until the project is confirmed (assigned), which turns it into a task.
create table if not exists upcoming_projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  company text not null,
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft','confirmed')),
  task_id uuid references tasks(id) on delete set null,
  created_by uuid references users(id) on delete set null,
  confirmed_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index if not exists upcoming_projects_status_idx on upcoming_projects (status, created_at desc);
-- Every task made when the draft was confirmed (one per work item and employee). task_id is the first.
alter table upcoming_projects add column if not exists task_ids uuid[] not null default '{}';

-- Files for a draft wait here (bytea) and are moved to Google Drive only on confirmation.
create table if not exists upcoming_project_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references upcoming_projects(id) on delete cascade,
  user_id uuid references users(id) on delete set null,
  name text not null,
  mime_type text not null default 'application/octet-stream',
  size integer not null,
  data bytea,
  status text not null default 'staged' check (status in ('staged','in_drive')),
  drive_file_id text,
  drive_link text,
  drive_path text,
  created_at timestamptz not null default now(),
  moved_at timestamptz
);
create index if not exists upcoming_project_files_project_idx on upcoming_project_files (project_id);

-- Web Push: one row per browser/device that turned on notifications.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  last_success_at timestamptz
);
create index if not exists push_subscriptions_user_idx on push_subscriptions (user_id);

-- Calendar: employee birthdays (set by the Developer) and dates anyone can mark.
alter table users add column if not exists birth_date date;
create table if not exists calendar_marks (
  id uuid primary key default gen_random_uuid(),
  mark_date date not null,
  title text not null,
  kind text not null default 'meeting' check (kind in ('meeting','project_alert','reminder','holiday')),
  mark_time text,
  notes text not null default '',
  visibility text not null default 'everyone' check (visibility in ('everyone','me')),
  created_by uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists calendar_marks_date_idx on calendar_marks (mark_date);

-- Which notification categories a user wants pushed to their devices (in-app bell always gets everything).
create table if not exists notification_prefs (
  user_id uuid primary key references users(id) on delete cascade,
  work boolean not null default true,
  reports boolean not null default true,
  news boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table notification_prefs add column if not exists fun boolean not null default true;
`;

export function defaultFeatures(): FeatureFlags {
  const admin = Object.fromEntries(Object.keys(ADMIN_FEATURES).map((k) => [k, true])) as FeatureFlags['admin'];
  const employee = Object.fromEntries(Object.keys(EMPLOYEE_FEATURES).map((k) => [k, true])) as FeatureFlags['employee'];
  return { admin, employee };
}

let ready: Promise<void> | null = null;

/** Changes whenever SCHEMA_SQL changes, so the full migration only runs after a schema update. */
const SCHEMA_VERSION = createHash('sha1').update(SCHEMA_SQL).digest('hex').slice(0, 16);

/**
 * Idempotent migration + first-run seed. Runs once per serverless instance.
 * A transaction-scoped advisory lock serialises concurrent cold starts.
 */
export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const sql = db();
      // Fast path for cold starts: one tiny query instead of re-running every CREATE statement.
      try {
        const [row] = await sql`select value from settings where key = 'schema_version'`;
        if (row?.value === SCHEMA_VERSION) return;
      } catch { /* first run: settings table doesn't exist yet */ }
      await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(784512309)`;
        await tx.unsafe(SCHEMA_SQL);
        const [{ count }] = await tx<{ count: number }[]>`select count(*)::int as count from users`;
        if (count === 0) {
          // Seed ONLY when the database is completely empty.
          const dev = await hashPassword('dev@123');
          const admin = await hashPassword('admin123');
          await tx`insert into users (login_id, name, role, designation, team_role, password_hash)
                   values ('dev@prosmack', 'Prosmack Developer', 'developer', 'Master Controller', 'member', ${dev}),
                          ('admin@prosmack', 'Prosmack Admin', 'admin', 'Operations', 'team_manager', ${admin})`;
          await tx`insert into audit_logs (action, target, meta) values ('system.seed', 'users', ${tx.json({ accounts: ['dev@prosmack', 'admin@prosmack'] })})`;
        }
        await tx`insert into settings (key, value) values ('features', ${tx.json(defaultFeatures() as any)}) on conflict (key) do nothing`;
        await tx`insert into settings (key, value) values ('schema_version', ${tx.json(SCHEMA_VERSION)})
          on conflict (key) do update set value = excluded.value`;
      });
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}
