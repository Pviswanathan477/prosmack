# Prosmack — Office CRM & Intelligence Newsroom

Production-ready full-stack PWA for Vercel: a role-based **Office CRM** (tasks & review, weekly schedules, shift attendance, 12 PM reports, analytics, Google Drive files) and a bilingual (**English / தமிழ்**) **Intelligence Newsroom**, with a server-side **Prosmack AI Copilot**.

| Layer | Tech |
|---|---|
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS + Lucide + Recharts (installable PWA) |
| API | One Vercel Serverless Function (`api/index.ts`) routing every `/api/*` request |
| Database | **PostgreSQL** (Supabase / Neon / Vercel Postgres) — the single source of truth |
| Auth | scrypt-salted hashes · HMAC-signed `HttpOnly; SameSite=Lax; Secure` cookies · server-side RBAC |
| AI | OpenAI (`OPENAI_API_KEY`), Anthropic Claude (`ANTHROPIC_API_KEY`) or Google Gemini (`GEMINI_API_KEY`), server-side only |

Nothing is stored in local JSON files. Accounts, passwords, tasks, attendance, schedules, reports, notifications, feature toggles and audit logs all live in Postgres, so they survive refreshes, redeploys and serverless cold starts.

---

## Default accounts

Seeded **only when the `users` table is empty** (first request against a fresh database):

| Login ID | Password | Role |
|---|---|---|
| `dev@prosmack` | `dev@123` | Developer — Master Controller |
| `admin@prosmack` | `admin123` | Admin — Operations |

**Change both passwords immediately after the first deployment** (Account & Security).

---

## Deploy to Vercel

1. **Create a Postgres database.** Supabase: *Project Settings → Database → Connection string → Transaction pooler* (port 6543). Neon/Vercel Postgres also work.
2. **Import this repo in Vercel.** The framework preset is detected from `vercel.json` (Vite, output `dist`).
3. **Add the environment variables** from [`.env.example`](.env.example):
   - `DATABASE_URL` *(required)*
   - `SESSION_SECRET` *(required, ≥ 32 chars)* — `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`
   - `CRON_SECRET` *(required for scheduled jobs)*
   - `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` **or** `GEMINI_API_KEY` — any one *(optional — rule-based fallbacks are used without one)*
   - `APP_TIMEZONE` (default `Asia/Kolkata`)
   - `VITE_GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`, optional `DRIVE_ROOT_FOLDER_ID` *(company Google Drive)*
4. **Deploy.** The schema is created automatically on the first API call (idempotent, guarded by an advisory lock). You can also run it ahead of time: `npm run db:migrate` or paste `db/schema.sql` into the SQL editor.

### Company Google Drive setup
Every file, from every employee, is saved in **one company folder**, whatever Google account (if any) the employee uses. The server holds the connection; employees never sign in to Google.

1. Google Cloud Console → enable **Google Drive API**.
2. *APIs & Services → Credentials → OAuth client ID → Web application*.
3. **Authorized redirect URIs:** `https://<your-domain>/api/drive/oauth/callback` (and `http://localhost:5173/api/drive/oauth/callback` for dev).
4. *OAuth consent screen* → **Publish app** ("In production"). In "Testing" Google expires the connection after 7 days.
5. Set `VITE_GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in Vercel and redeploy. The company folder defaults to `1t2G_Tz5AV2nOzlz0T8MiED6SVwndhOMj`; override with `DRIVE_ROOT_FOLDER_ID`.
6. Sign in as Admin → **Project Files → Connect company Drive** and choose the Google account that owns the folder (or has Editor access).

**Upcoming Projects** (Admin → *Upcoming Projects*) holds draft projects with only a name and a company. Files added to a draft are kept in Postgres and are **not** sent to Drive. *Confirm project* allocates the work: add one or more works (work name + an employee, or *All employees*), or describe the work and use *AI allocate by role*. Each work becomes a normal task, gets Start / Progress check / Deliver milestones on the employee's weekly schedule, and only then are the draft's files moved into `<Company folder> / <Employee> / <DD-MM-YYYY> / <Project>` (first work's employee).

Uploads are organised as `<Company folder> / <Employee> / <DD-MM-YYYY> / <Project> / <file>`. The refresh token is stored AES-256-GCM encrypted (key derived from `SESSION_SECRET`) and the access token never reaches a browser. The browser gets a one-file upload link and sends the bytes straight to Google, falling back to < 4 MB chunks through the API. Approved 5 PM work-report files are moved into Drive by the server.

### Scheduled jobs (Vercel Cron, `vercel.json`)
| Path | UTC | Purpose |
|---|---|---|
| `/api/cron/briefing?slot=morning` | 01:30 | 7:00 AM IST morning briefing (EN + TA) |
| `/api/cron/noon-reminders` | 06:30 | 12:00 PM IST report reminders |
| `/api/cron/briefing?slot=evening` | 13:30 | 7:00 PM IST evening briefing |

Cron calls are authenticated with `Authorization: Bearer $CRON_SECRET`. The 12 PM reminder is also **timezone-aware per employee**: each employee's client checks every minute and the server raises the reminder (once per day, de-duplicated) as soon as it's past noon in *their* timezone. Briefings are generated on demand if the cron hasn't run yet.

---

## Local development

```bash
cp .env.example .env      # set DATABASE_URL + SESSION_SECRET (DATABASE_SSL=disable for a local Postgres)
npm install
npm run dev               # API on :3001 (tsx) + Vite on :5173 with /api proxy
```

```bash
npm run test:api          # 47-check end-to-end API smoke test (needs the API running)
npm run typecheck
npm run build
```

---

## Roles & permissions (enforced on every API route)

| Capability | Developer | Admin | Employee |
|---|:-:|:-:|:-:|
| Create / edit / suspend / delete **Admins** | ✅ | — | — |
| Create / edit / suspend / delete **Employees** | ✅ | ✅ *(toggle)* | — |
| Reset any password | ✅ | employees *(toggle)* | — |
| Live feature toggles · audit logs | ✅ | — | — |
| Assign / review / delete tasks, AI Project Split | ✅ | ✅ *(toggles)* | — |
| Schedules, attendance calendar, reports, analytics, CSV/JSON exports | all | ✅ *(toggles)* | own data only |
| Newsroom, Copilot, Drive | ✅ | *(toggles)* | *(toggles)* |

Developers bypass feature toggles; Admin/Employee features are checked server-side against the live flags.

### Security notes
- Passwords: `scrypt` (N=16384, r=8, p=1, 16-byte salt), constant-time compare, dummy hash for unknown users.
- Sessions: stateless signed cookie carrying `user id + session_version`. Password resets, password changes and suspensions bump the version, which signs out other sessions instantly on every serverless instance.
- Brute-force limits: 8 failures per login ID / 10 per IP per 15 minutes (tracked in Postgres, so it works across instances).
- CSRF: `SameSite=Lax` plus a required `X-Prosmack: 1` header on every mutating request.
- CSV exports neutralise formula injection (`= + - @ \t \r` prefixed with `'`).
- AI keys are read only from server env vars; the UI never asks for a key. Copilot context is role-scoped (employees only ever see their own data).
- `.docx` previews render inside a sandboxed iframe; Markdown is rendered as React elements (no `innerHTML`).

---

## Feature map

**Office CRM**
- **Tasks:** single task, *assign to all active employees*, or **AI Project Split** (brief → subtasks matched by department/designation, editable before confirming). Max **3 active projects** per employee, enforced transactionally. When an employee drops to 0 active projects, Team Leads, Team Managers, Admins and Developers are notified that they're *Available*.
- **Lifecycle:** `Assigned → In Progress (0–100 % slider + notes) → Submitted → Approved / Correction Requested (feedback) / Trash`, with a per-task activity timeline.
- **Weekly schedule (Mon–Sat):** day-based milestones with progress and **AI Auto-Schedule**.
- **Attendance:** Shift Login/Logoff (Office/Remote/Field), daily duration, monthly 7-column calendar, per-employee filter, AI insights, CSV export.
- **Attendance calendar:** Sundays marked as weekend leave; DoPT gazetted holidays (built in, `server/lib/holidays.ts`) plus festivals from Google's public "Holidays in India" calendar (cached daily, override with `HOLIDAY_ICS_URL`); Today's special card; Developers set employee birthdays; everyone can mark meetings, project alerts and reminders (for everyone or only themselves); Admins/Developers add company holidays and can delete attendance records.
- **12 PM reports:** Updated Status, Overall Progress %, Brief Description, Additional Notes, linked tasks, AI drafter, timezone-aware reminder, admin status board.
- **Analytics:** KPIs, average turnaround (hours/days), per-employee charts and table, CSV/JSON exports (analytics, tasks, reports).
- **Drive files:** browser, upload with progress, in-app viewer (Drive preview, PDF, images, DOCX, XLSX, ZIP, audio, video, text).

**Intelligence Newsroom**
- Six desks (TN Politics, India Politics, Geopolitics, Business, Economy, Technology) in English and Tamil from Google News RSS.
- Strict today + yesterday window (org timezone), near-duplicate headline removal (token Jaccard), breaking flags.
- Each story: 3-line summary, *Why It Matters*, *Business Opportunity*, *Political/Industry Implications*, source link. AI enrichment runs in small bounded batches.
- 7 AM / 7 PM AI briefings, keyword alerts (bell notifications), research folders and saved articles with `localStorage` offline fallback and sync-on-reconnect.

**Prosmack AI Copilot:** streaming slide-over drawer, aware of the active workspace, grounded in a role-scoped snapshot of CRM data or newsroom headlines.

---

## Project layout

```
api/index.ts            Vercel function → server/app.ts
server/app.ts           router, CSRF check, error handling
server/lib/             db, schema+seed, auth/session/RBAC, password, ai, news, csv, time, notify, audit
server/routes/          auth, users, settings(+audit), tasks, schedules, attendance, reports, notifications, analytics, ai, news, cron
shared/types.ts         types & constants shared by API and UI
src/                    React app (pages, components, lib)
public/                 manifest, service worker, icons
db/schema.sql           schema for manual provisioning
scripts/smoke.ts        end-to-end API test
```
