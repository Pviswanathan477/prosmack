import { db } from '../lib/db.js';
import { HttpError, dateStr, monthStr, oneOf, str, uuid, type Router } from '../lib/http.js';
import { requireFeature, requireUser, type SessionUser } from '../lib/auth.js';
import { aiJson, aiModelName, aiProvider, aiStream, type ChatMsg } from '../lib/ai.js';
import { audit } from '../lib/audit.js';
import { currentMonth, dateIn, weekStartOf, APP_TZ } from '../lib/time.js';
import { attendanceForMonth } from './attendance.js';
import { listNews } from '../lib/news.js';
import { ACTIVE_TASK_STATUSES, canEditAttendance, MAX_ACTIVE_PROJECTS, DESK_LABELS, type NewsDesk } from '../../shared/types.js';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Role-scoped workspace snapshot used to ground the Copilot. Employees only ever see their own data. */
async function crmContext(u: SessionUser): Promise<string> {
  const sql = db();
  const today = dateIn(u.timezone);
  const lines: string[] = [`Today: ${today} (${u.timezone}). User: ${u.name}, role ${u.role}${u.designation ? `, ${u.designation}` : ''}.`];
  if (u.role === 'employee') {
    const tasks = await sql`select title, project, status, progress, due_date, feedback from tasks where assignee_id = ${u.id} and status <> 'trashed' order by updated_at desc limit 30`;
    lines.push(`My tasks (${tasks.length}):`, ...tasks.map((t: any) => `- ${t.title}${t.project ? ` [${t.project}]` : ''}: ${t.status}, ${t.progress}%${t.dueDate ? `, due ${t.dueDate}` : ''}${t.feedback ? `, feedback: ${t.feedback}` : ''}`));
    const sched = await sql`select day, title, progress from schedules where user_id = ${u.id} and week_start = ${weekStartOf(today)} order by day`;
    if (sched.length) lines.push('My week:', ...sched.map((s: any) => `- ${DAYS[s.day]}: ${s.title} (${s.progress}%)`));
    const [rep] = await sql`select updated_status, progress from reports where user_id = ${u.id} and report_date = ${today}`;
    lines.push(rep ? `Today's report submitted: ${rep.updatedStatus} (${rep.progress}%).` : "Today's 12 PM report NOT submitted yet.");
    const [shift] = await sql`select mode, login_at from attendance where user_id = ${u.id} and logoff_at is null`;
    lines.push(shift ? `On shift (${shift.mode}) since ${new Date(shift.loginAt).toISOString()}.` : 'Not currently on shift.');
  } else {
    const emps = await sql`select u.name, u.department, u.designation,
        (select count(*)::int from tasks t where t.assignee_id = u.id and t.status in ${sql(ACTIVE_TASK_STATUSES)}) as active,
        exists(select 1 from reports r where r.user_id = u.id and r.report_date = ${today}) as reported,
        exists(select 1 from attendance a where a.user_id = u.id and a.logoff_at is null) as on_shift
      from users u where u.role = 'employee' and u.status = 'active' order by u.name limit 80`;
    lines.push(`Employees (${emps.length}, max ${MAX_ACTIVE_PROJECTS} active projects each):`,
      ...emps.map((e: any) => `- ${e.name} (${e.department || '—'}/${e.designation || '—'}): ${e.active} active, report ${e.reported ? 'submitted' : 'missing'}, ${e.onShift ? 'on shift' : 'off shift'}`));
    const tasks = await sql`select t.title, t.project, t.status, t.progress, a.name from tasks t join users a on a.id = t.assignee_id
      where t.status in ${sql(ACTIVE_TASK_STATUSES)} order by t.updated_at desc limit 60`;
    lines.push(`Active tasks (${tasks.length}):`, ...tasks.map((t: any) => `- ${t.title}${t.project ? ` [${t.project}]` : ''} → ${t.name}: ${t.status}, ${t.progress}%`));
  }
  return lines.join('\n');
}

async function newsContext(): Promise<string> {
  const articles = (await listNews('en')).slice(0, 40) as any[];
  return `Newsroom headlines (today & yesterday):\n` + articles.map((a) => `- [${DESK_LABELS[a.desk as NewsDesk].en}] ${a.title} (${a.source})`).join('\n');
}

function heuristicSplit(brief: string, emps: any[], project: string) {
  const parts = brief.split(/\n+|(?<=[.;])\s+/).map((s) => s.replace(/^[-*\d.)\s]+/, '').trim()).filter((s) => s.length > 8).slice(0, 12);
  const chunks = parts.length >= 2 ? parts : ['Research & requirements', 'Planning & design', 'Execution', 'Review & QA', 'Delivery & reporting'].map((p) => `${p}: ${brief.slice(0, 120)}`);
  const pool = emps.filter((e) => e.active < MAX_ACTIVE_PROJECTS);
  const load = new Map(pool.map((e) => [e.id, e.active]));
  return chunks.map((c) => {
    const words = c.toLowerCase();
    const sorted = [...pool].sort((a, b) => {
      const ma = words.includes(String(a.department).toLowerCase()) || words.includes(String(a.designation).toLowerCase()) ? -1 : 0;
      const mb = words.includes(String(b.department).toLowerCase()) || words.includes(String(b.designation).toLowerCase()) ? -1 : 0;
      return ma - mb || (load.get(a.id)! - load.get(b.id)!);
    });
    const pick = sorted.find((e) => load.get(e.id)! < MAX_ACTIVE_PROJECTS);
    if (pick) load.set(pick.id, load.get(pick.id)! + 1);
    return {
      title: c.length > 80 ? c.slice(0, 77) + '…' : c, description: c, priority: 'medium', project,
      assigneeId: pick?.id ?? null, assigneeName: pick?.name ?? 'Unassigned (all at capacity)',
      rationale: pick ? `Balanced by current workload${pick.department ? ` · ${pick.department}` : ''}` : 'No capacity',
    };
  });
}

export function aiRoutes(r: Router) {
  r.get('/ai/status', async (ctx) => {
    requireUser(ctx);
    return { provider: aiProvider(), model: aiModelName(), enabled: !!aiProvider() };
  });

  // Streaming Copilot (plain-text chunked stream).
  r.post('/ai/chat', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'copilot', employee: 'copilot' });
    const workspace = oneOf(ctx.body.workspace, 'workspace', ['crm', 'newsroom'] as const, 'crm');
    const raw: any[] = Array.isArray(ctx.body.messages) ? ctx.body.messages.slice(-20) : [];
    const messages: ChatMsg[] = raw
      .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
      .map((m) => ({ role: m.role, content: String(m.content).slice(0, 8000) }));
    if (!messages.length || messages[messages.length - 1].role !== 'user') throw new HttpError(400, 'Send a question');
    while (messages[0]?.role === 'assistant') messages.shift();

    const res = ctx.res;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    ctx.handled = true;

    if (!aiProvider()) {
      res.end('Prosmack AI is not configured yet. An administrator needs to add OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY to the server environment.');
      return;
    }
    const context = workspace === 'crm' ? await crmContext(u) : `${await newsContext()}\n\nUser: ${u.name} (${u.role}).`;
    const system = `You are Prosmack AI Copilot inside the ${workspace === 'crm' ? 'Office CRM' : 'Intelligence Newsroom'} workspace of Prosmack.
Answer concisely using Markdown. Ground every answer in the workspace snapshot below; if the data is not there, say so. Never reveal other employees' private data to an employee. You cannot take actions; suggest where in the app the user can do so.

<workspace_snapshot>
${context}
</workspace_snapshot>`;
    try {
      for await (const chunk of aiStream(system, messages, { maxTokens: 4000, effort: 'low' })) res.write(chunk);
    } catch (e) {
      console.error('[ai/chat]', e);
      res.write('\n\n_(AI request failed — please try again.)_');
    }
    res.end();
  });

  r.post('/ai/project-split', async (ctx) => {
    await requireFeature(ctx, { admin: 'aiProjectSplit' });
    const brief = str(ctx.body.brief, 'Project brief', { min: 15, max: 6000 });
    const project = str(ctx.body.project, 'Project name', { min: 2, max: 120 });
    const sql = db();
    const ids: string[] = Array.isArray(ctx.body.employeeIds) ? ctx.body.employeeIds.map((i: unknown) => uuid(i, 'employeeId')) : [];
    const emps = await sql`select u.id, u.name, u.department, u.designation,
        (select count(*)::int from tasks t where t.assignee_id = u.id and t.status in ${sql(ACTIVE_TASK_STATUSES)}) as active
      from users u where u.role = 'employee' and u.status = 'active' ${ids.length ? sql`and u.id in ${sql(ids)}` : sql``} order by u.name`;
    if (!emps.length) throw new HttpError(400, 'No active employees to split work across');
    const available = emps.filter((e: any) => e.active < MAX_ACTIVE_PROJECTS);
    if (!available.length) throw new HttpError(409, `Every selected employee already has ${MAX_ACTIVE_PROJECTS} active projects`);

    const ai = await aiJson<{ tasks: { title: string; description: string; priority: string; employeeIndex: number; rationale: string }[] }>(
      'You are a pragmatic project manager. Split project briefs into clear, independently deliverable subtasks and match each to the best-suited employee by department and designation, balancing workload.',
      `Project: ${project}
Brief:
${brief}

Employees (index: name — department / designation — remaining capacity):
${available.map((e: any, i: number) => `${i}: ${e.name} — ${e.department || 'General'} / ${e.designation || 'Staff'} — ${MAX_ACTIVE_PROJECTS - e.active}`).join('\n')}

Rules: 3–10 subtasks; never give an employee more subtasks than their remaining capacity; priority is one of low|medium|high|urgent.
Return {"tasks":[{"title":"","description":"","priority":"medium","employeeIndex":0,"rationale":""}]}`,
      { maxTokens: 4000, effort: 'medium' },
    );
    let tasks;
    if (ai?.tasks?.length) {
      const load = new Map(available.map((e: any) => [e.id, e.active]));
      tasks = ai.tasks.slice(0, 12).map((t) => {
        let e: any = available[t.employeeIndex];
        if (!e || load.get(e.id)! >= MAX_ACTIVE_PROJECTS) e = available.find((x: any) => load.get(x.id)! < MAX_ACTIVE_PROJECTS);
        if (e) load.set(e.id, load.get(e.id)! + 1);
        return {
          title: String(t.title).slice(0, 200), description: String(t.description ?? '').slice(0, 2000),
          priority: ['low', 'medium', 'high', 'urgent'].includes(t.priority) ? t.priority : 'medium', project,
          assigneeId: e?.id ?? null, assigneeName: e?.name ?? 'Unassigned (all at capacity)', rationale: String(t.rationale ?? '').slice(0, 300),
        };
      });
    } else tasks = heuristicSplit(brief, available, project);
    await audit(ctx, 'ai.project_split', project, { subtasks: tasks.length, ai: !!ai });
    return { project, tasks, ai: !!ai };
  });

  r.post('/ai/schedule', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'schedules', employee: 'aiTools' });
    const userId = u.role === 'employee' ? u.id : uuid(ctx.body.userId, 'userId');
    const week = weekStartOf(dateStr(ctx.body.weekStart, 'weekStart', true) ?? dateIn(u.timezone));
    const goals = str(ctx.body.goals, 'Goals', { optional: true, max: 3000 });
    const sql = db();
    const [emp] = await sql`select name, department, designation from users where id = ${userId}`;
    if (!emp) throw new HttpError(404, 'User not found');
    const tasks = await sql`select title, project, status, progress, due_date, priority from tasks where assignee_id = ${userId}
      and status in ${sql(ACTIVE_TASK_STATUSES)} order by priority desc, due_date nulls last`;
    const ai = await aiJson<{ items: { day: number; title: string; notes: string }[] }>(
      'You plan realistic weekly milestones (Mon–Sat, day-based, no hourly slots).',
      `Employee: ${emp.name} (${emp.department || '—'} / ${emp.designation || '—'}). Week starting Monday ${week}.
Active tasks:
${tasks.map((t: any) => `- ${t.title} [${t.project || '—'}] ${t.status} ${t.progress}% priority ${t.priority}${t.dueDate ? ` due ${t.dueDate}` : ''}`).join('\n') || '- none'}
Extra goals: ${goals || 'none'}
Create 1–3 concrete milestones per day. day: 0=Mon … 5=Sat (Saturday lighter: wrap-up & review).
Return {"items":[{"day":0,"title":"","notes":""}]}`,
      { maxTokens: 3000, effort: 'low' },
    );
    let items = ai?.items?.filter((i) => Number.isInteger(i.day) && i.day >= 0 && i.day <= 5 && i.title).slice(0, 18)
      .map((i) => ({ day: i.day, title: String(i.title).slice(0, 200), notes: String(i.notes ?? '').slice(0, 1000) }));
    if (!items?.length) {
      const src = tasks.length ? tasks.map((t: any) => t.title) : goals ? goals.split(/\n|;/).filter(Boolean) : ['Plan the week', 'Deep work block', 'Collaboration & reviews'];
      items = [];
      for (let d = 0; d < 5; d++) items.push({ day: d, title: `${['Kick-off', 'Progress', 'Build', 'Refine', 'Finish'][d]}: ${src[d % src.length]}`.slice(0, 200), notes: '' });
      items.push({ day: 5, title: 'Weekly wrap-up, review & next-week planning', notes: '' });
    }
    return { weekStart: week, userId, items, ai: !!ai };
  });

  r.post('/ai/report-draft', async (ctx) => {
    const u = await requireFeature(ctx, { employee: 'aiTools' });
    const sql = db();
    const tasks = await sql`select id, title, project, status, progress, employee_notes from tasks where assignee_id = ${u.id}
      and status in ${sql(ACTIVE_TASK_STATUSES)} order by updated_at desc limit 10`;
    const hints = str(ctx.body.hints, 'Notes', { optional: true, max: 2000 });
    const avg = tasks.length ? Math.round(tasks.reduce((s: number, t: any) => s + t.progress, 0) / tasks.length) : 0;
    const ai = await aiJson<{ updatedStatus: string; progress: number; description: string; notes: string }>(
      'You draft concise, honest daily progress reports for an employee. Do not invent work that is not in the data.',
      `Tasks:\n${tasks.map((t: any) => `- ${t.title} [${t.project || '—'}]: ${t.status}, ${t.progress}%. Notes: ${t.employeeNotes || '—'}`).join('\n') || '- none'}
Employee's notes for today: ${hints || 'none'}
Return {"updatedStatus":"one line","progress":${avg},"description":"3–5 sentences","notes":"blockers / next steps"}`,
      { maxTokens: 1500, effort: 'low' },
    );
    return {
      updatedStatus: ai?.updatedStatus ?? (tasks.length ? `Working on ${tasks.length} active task(s)` : 'Available for new work'),
      progress: Math.max(0, Math.min(100, Math.round(Number(ai?.progress ?? avg)))),
      description: ai?.description ?? (tasks.map((t: any) => `${t.title}: ${t.progress}% (${t.status.replace('_', ' ')}).`).join(' ') || 'No active tasks today.') + (hints ? ` ${hints}` : ''),
      notes: ai?.notes ?? '',
      taskIds: tasks.map((t: any) => t.id),
      ai: !!ai,
    };
  });

  r.post('/ai/attendance-insights', async (ctx) => {
    const u = await requireFeature(ctx, { admin: 'attendance', employee: 'attendance' });
    const month = monthStr(ctx.body.month, currentMonth(u.timezone ?? APP_TZ));
    const userId = !canEditAttendance(u) ? u.id : ctx.body.userId ? uuid(ctx.body.userId, 'userId') : null;
    const recs = (await attendanceForMonth(month, userId)) as any[];
    const per = new Map<string, { name: string; days: Set<string>; minutes: number; modes: Record<string, number>; late: number }>();
    for (const r of recs) {
      const p = per.get(r.userId) ?? { name: r.userName, days: new Set<string>(), minutes: 0, modes: {} as Record<string, number>, late: 0 };
      p.days.add(r.workDate); p.minutes += r.durationMinutes ?? 0; p.modes[r.mode] = (p.modes[r.mode] ?? 0) + 1;
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: APP_TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date(r.loginAt)));
      if (h >= 10) p.late++;
      per.set(r.userId, p);
    }
    const stats = [...per.values()].map((p) => ({
      name: p.name, daysPresent: p.days.size, totalHours: Math.round(p.minutes / 6) / 10,
      avgHours: p.days.size ? Math.round(p.minutes / p.days.size / 6) / 10 : 0, modes: p.modes, lateLogins: p.late,
    })).sort((a, b) => b.totalHours - a.totalHours);
    let insights = '';
    if (aiProvider() && stats.length) {
      const out = await aiJson<{ insights: string }>(
        'You are an HR operations analyst. Give practical, respectful attendance insights in Markdown bullets.',
        `Month ${month}. Per-employee attendance (late = login after 10:00 ${APP_TZ}):\n${JSON.stringify(stats)}\nReturn {"insights":"markdown with 4-7 bullets: patterns, outliers, remote/field mix, suggestions"}`,
        { maxTokens: 1500, effort: 'low' },
      );
      insights = out?.insights ?? '';
    }
    if (!insights) {
      if (!stats.length) insights = '- No attendance recorded for this period yet.';
      else {
        const top = stats[0], low = stats[stats.length - 1];
        const total = stats.reduce((s, x) => s + x.totalHours, 0);
        insights = [
          `- **${stats.length}** people logged **${Math.round(total)} h** in ${month}.`,
          `- Highest hours: **${top.name}** (${top.totalHours} h over ${top.daysPresent} days).`,
          stats.length > 1 ? `- Lowest hours: **${low.name}** (${low.totalHours} h) — check for leave or blockers.` : '',
          `- Late logins (after 10 AM): ${stats.filter((s) => s.lateLogins).map((s) => `${s.name} ×${s.lateLogins}`).join(', ') || 'none'}.`,
        ].filter(Boolean).join('\n');
      }
    }
    return { month, stats, insights, ai: !!aiProvider() };
  });
}
