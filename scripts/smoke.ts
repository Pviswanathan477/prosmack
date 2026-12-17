export {};
// End-to-end API smoke test against a running API (npm run dev:api) and a real Postgres.
const BASE = process.env.API_BASE || 'http://localhost:3001/api';
const jars: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown) {
  const res = await fetch(BASE + path, {
    method, headers: { 'Content-Type': 'application/json', 'X-Prosmack': '1', Cookie: jars[who] ?? '' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const sc = res.headers.getSetCookie?.() ?? [];
  for (const c of sc) jars[who] = c.split(';')[0];
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data: data as any };
}
let failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  console.log(`${cond ? '✔' : '✘'} ${name}`, cond ? '' : JSON.stringify(extra)?.slice(0, 300));
  if (!cond) failed++;
}

const r1 = await call('anon', 'GET', '/auth/me');
check('anon /auth/me → 401', r1.status === 401, r1);
const bad = await call('anon', 'POST', '/auth/login', { loginId: 'dev@prosmack', password: 'nope' });
check('wrong password → 401', bad.status === 401, bad);
const dev = await call('dev', 'POST', '/auth/login', { loginId: 'dev@prosmack', password: 'dev@123' });
check('developer login', dev.status === 200 && dev.data.user.role === 'developer', dev);
check('no password hash leaked', !JSON.stringify(dev.data).includes('scrypt'));
const adm = await call('admin', 'POST', '/auth/login', { loginId: 'admin@prosmack', password: 'admin123' });
check('admin login', adm.status === 200 && adm.data.user.role === 'admin', adm);
const csrf = await fetch(BASE + '/tasks', { method: 'POST', headers: { Cookie: jars.admin, 'Content-Type': 'application/json' }, body: '{}' });
check('mutations without X-Prosmack header → 403', csrf.status === 403);

const stamp = Date.now().toString(36);
const e1 = await call('admin', 'POST', '/users', { loginId: `emp1.${stamp}`, name: 'Asha Kumar', password: 'secret12', role: 'employee', department: 'Design', designation: 'UI Designer', mustChangePassword: false });
const e2 = await call('admin', 'POST', '/users', { loginId: `emp2.${stamp}`, name: 'Ravi Shankar', password: 'secret12', role: 'employee', department: 'Engineering', designation: 'Developer', teamRole: 'team_lead', mustChangePassword: false });
check('admin creates employees', e1.status === 200 && e2.status === 200, [e1, e2]);
const admCreatesAdmin = await call('admin', 'POST', '/users', { loginId: `adm.${stamp}`, name: 'X Admin', password: 'secret12', role: 'admin' });
check('admin cannot create admin → 403', admCreatesAdmin.status === 403, admCreatesAdmin);
const emp = await call('emp', 'POST', '/auth/login', { loginId: `emp1.${stamp}`, password: 'secret12' });
check('employee login', emp.status === 200, emp);
const empUsers = await call('emp', 'GET', '/users');
check('employee cannot list users → 403', empUsers.status === 403, empUsers);
const empAudit = await call('emp', 'GET', '/audit');
check('employee cannot read audit → 403', empAudit.status === 403);

const E1 = e1.data.user.id, E2 = e2.data.user.id;
const tasks = [];
for (let i = 0; i < 3; i++) tasks.push(await call('admin', 'POST', '/tasks', { title: `Task ${i}`, project: 'Alpha', assigneeId: E1 }));
check('3 tasks created', tasks.every((t) => t.status === 200), tasks.map((t) => t.data));
const fourth = await call('admin', 'POST', '/tasks', { title: 'Task 4', assigneeId: E1 });
check('4th active task blocked by workload cap → 409', fourth.status === 409, fourth);
const empTasks = await call('emp', 'GET', '/tasks');
check('employee sees only own tasks', empTasks.status === 200 && empTasks.data.tasks.every((t: any) => t.assigneeId === E1) && empTasks.data.tasks.length === 3, empTasks.data);

const t0 = tasks[0].data.tasks[0].id;
const prog = await call('emp', 'PATCH', `/tasks/${t0}`, { progress: 40, employeeNotes: 'Started wireframes' });
check('employee progress → in_progress', prog.status === 200 && prog.data.task.status === 'in_progress' && prog.data.task.progress === 40, prog);
const sub = await call('emp', 'POST', `/tasks/${t0}/submit`, {});
check('employee submits', sub.data.task?.status === 'submitted', sub);
const corr = await call('admin', 'POST', `/tasks/${t0}/review`, { decision: 'correction', feedback: 'Fix spacing' });
check('admin requests correction', corr.data.task?.status === 'correction' && corr.data.task.feedback === 'Fix spacing', corr);
await call('emp', 'POST', `/tasks/${t0}/submit`, {});
const appr = await call('admin', 'POST', `/tasks/${t0}/review`, { decision: 'approve' });
check('admin approves', appr.data.task?.status === 'approved', appr);
for (const t of tasks.slice(1)) await call('admin', 'POST', `/tasks/${t.data.tasks[0].id}/review`, { decision: 'trash' });
const notes = await call('admin', 'GET', '/notifications');
check('leadership notified when employee is Available', notes.data.notifications.some((n: any) => n.kind === 'available' && n.title.includes('Asha')), notes.data);

const all = await call('admin', 'POST', '/tasks', { title: 'Company-wide update', assignAll: true });
check('assign to all employees', all.status === 200 && all.data.tasks.length >= 2, all.data);

const split = await call('admin', 'POST', '/ai/project-split', { project: 'Website revamp', brief: 'Design new landing page mockups. Build the frontend in React. Write launch blog post. QA across mobile devices.' });
check('AI project split proposal', split.status === 200 && split.data.tasks.length >= 2, split.data);
const bulk = await call('admin', 'POST', '/tasks/bulk', { project: 'Website revamp', tasks: split.data.tasks.filter((t: any) => t.assigneeId) });
check('bulk create from split', bulk.status === 200, bulk.data);

const login = await call('emp', 'POST', '/attendance/login', { mode: 'remote' });
check('shift login', login.status === 200, login);
const dbl = await call('emp', 'POST', '/attendance/login', { mode: 'office' });
check('double shift login blocked', dbl.status === 409, dbl);
const off = await call('emp', 'POST', '/attendance/logoff', {});
check('shift logoff', off.status === 200, off);
const cal = await call('admin', 'GET', '/attendance');
check('admin attendance calendar', cal.status === 200 && cal.data.records.length >= 1, cal.data);
const csv = await fetch(BASE + '/attendance/export', { headers: { Cookie: jars.admin } });
check('attendance CSV export', csv.status === 200 && (csv.headers.get('content-type') || '').includes('text/csv'));

// Attendance corrections: Admins and Team Leads can edit in/out times; regular employees cannot.
await call('lead', 'POST', '/auth/login', { loginId: `emp2.${stamp}`, password: 'secret12' });
const recId = cal.data.records.find((r: any) => r.userId === E1)?.id;
const T0 = Date.now() - 60_000;
const hAgo = (h: number) => new Date(T0 - h * 3600_000).toISOString();
const empEdit = await call('emp', 'PATCH', `/attendance/records/${recId}`, { loginAt: hAgo(9), logoffAt: hAgo(1) });
check('employee cannot edit attendance → 403', empEdit.status === 403, empEdit);
const empPeople = await call('emp', 'GET', '/attendance/people');
check('employee cannot list attendance people → 403', empPeople.status === 403, empPeople);
const leadTeam = await call('lead', 'GET', '/attendance');
check('team lead sees whole team attendance', leadTeam.status === 200 && leadTeam.data.records.some((r: any) => r.userId === E1), leadTeam.data);
const leadEdit = await call('lead', 'PATCH', `/attendance/records/${recId}`, { loginAt: hAgo(9), logoffAt: hAgo(1), mode: 'office' });
check('team lead edits in/out time', leadEdit.status === 200 && leadEdit.data.durationMinutes === 480, leadEdit);
const edited = (await call('admin', 'GET', `/attendance?userId=${E1}`)).data.records.find((r: any) => r.id === recId);
check('edit recorded with editor name', edited?.mode === 'office' && edited?.editedByName === 'Ravi Shankar', edited);
const badEdit = await call('lead', 'PATCH', `/attendance/records/${recId}`, { loginAt: hAgo(2), logoffAt: hAgo(3) });
check('out before in → 400', badEdit.status === 400, badEdit);
const futureEdit = await call('admin', 'PATCH', `/attendance/records/${recId}`, { logoffAt: new Date(Date.now() + 3 * 3600_000).toISOString() });
check('future out time → 400', futureEdit.status === 400, futureEdit);
const added = await call('admin', 'POST', '/attendance/records', { userId: E1, mode: 'field', loginAt: hAgo(30), logoffAt: hAgo(26) });
check('admin adds missed shift', added.status === 200 && added.data.durationMinutes === 240, added);
const overlap = await call('admin', 'POST', '/attendance/records', { userId: E1, mode: 'field', loginAt: hAgo(29), logoffAt: hAgo(27) });
check('overlapping shift → 409', overlap.status === 409, overlap);
const adminEdit = await call('admin', 'PATCH', `/attendance/records/${added.data.id}`, { loginAt: hAgo(31) });
check('admin edits in time', adminEdit.status === 200 && adminEdit.data.durationMinutes === 300, adminEdit);
await call('lead', 'POST', '/attendance/login', { mode: 'office' });
const leadOwn = (await call('lead', 'GET', `/attendance?userId=${E2}`)).data.records[0];
const leadSelf = await call('lead', 'PATCH', `/attendance/records/${leadOwn?.id}`, { loginAt: hAgo(8) });
check('team lead cannot edit own attendance → 403', leadSelf.status === 403, leadSelf);
const adminOnLead = await call('admin', 'PATCH', `/attendance/records/${leadOwn?.id}`, { loginAt: hAgo(2) });
check('admin edits open shift, keeps it open', adminOnLead.status === 200 && adminOnLead.data.durationMinutes === null, adminOnLead);
await call('lead', 'POST', '/attendance/logoff', {});

const draft = await call('emp', 'POST', '/ai/report-draft', {});
check('AI report draft', draft.status === 200 && typeof draft.data.description === 'string', draft.data);
const rep = await call('emp', 'PUT', '/reports/today', { updatedStatus: '=HYPERLINK("x")', progress: 55, description: 'Worked on the landing page mockups.', notes: '', taskIds: [] });
check('submit daily report', rep.status === 200, rep);
const repCsv = await (await fetch(BASE + '/analytics/export?kind=reports&format=csv', { headers: { Cookie: jars.admin } })).text();
check('CSV formula injection neutralised', repCsv.includes("'=HYPERLINK"), repCsv.slice(0, 300));

const week = new Date().toISOString().slice(0, 10);
const sched = await call('admin', 'POST', '/ai/schedule', { userId: E2, weekStart: week, goals: 'Ship API' });
check('AI auto-schedule', sched.status === 200 && sched.data.items.length >= 6, sched.data);
const apply = await call('admin', 'POST', '/schedules/bulk', { userId: E2, weekStart: week, items: sched.data.items, replace: true });
check('apply schedule', apply.status === 200, apply);
const empSched = await call('emp', 'GET', `/schedules?weekStart=${week}`);
check('employee sees only own schedule', empSched.data.items.every((i: any) => i.userId === E1), empSched.data);

const an = await call('admin', 'GET', '/analytics');
check('analytics KPIs', an.status === 200 && typeof an.data.kpis.tasksApproved === 'number' && an.data.kpis.tasksApproved >= 1, an.data.kpis);
const ins = await call('admin', 'POST', '/ai/attendance-insights', {});
check('attendance insights', ins.status === 200 && ins.data.insights.length > 0, ins.data);

const feat = await call('dev', 'PUT', '/settings/features', { admin: { manageEmployees: false } });
check('developer toggles admin feature', feat.status === 200 && feat.data.features.admin.manageEmployees === false, feat);
const blocked = await call('admin', 'POST', '/users', { loginId: `emp3.${stamp}`, name: 'Blocked', password: 'secret12' });
check('admin blocked after toggle → 403', blocked.status === 403, blocked);
await call('dev', 'PUT', '/settings/features', { admin: { manageEmployees: true } });

const reset = await call('dev', 'POST', `/users/${E1}/reset-password`, { password: 'newpass99', mustChangePassword: false });
check('developer resets password', reset.status === 200);
const stale = await call('emp', 'GET', '/auth/me');
check('old session invalidated after reset', stale.status === 401, stale);
const relog = await call('emp', 'POST', '/auth/login', { loginId: `emp1.${stamp}`, password: 'newpass99' });
check('login with new password', relog.status === 200);
const chg = await call('emp', 'POST', '/auth/change-password', { currentPassword: 'newpass99', newPassword: 'mine1234' });
check('employee changes own password', chg.status === 200, chg);
const still = await call('emp', 'GET', '/auth/me');
check('session survives own password change', still.status === 200, still);
const susp = await call('dev', 'PATCH', `/users/${E2}`, { status: 'suspended' });
check('developer suspends', susp.status === 200 && susp.data.user.status === 'suspended', susp);
const susLogin = await call('x', 'POST', '/auth/login', { loginId: `emp2.${stamp}`, password: 'secret12' });
check('suspended user cannot sign in', susLogin.status === 403, susLogin);
const audit = await call('dev', 'GET', '/audit?limit=5');
check('developer reads audit logs', audit.status === 200 && audit.data.logs.length > 0, audit);
const news = await call('emp', 'GET', '/news?lang=en');
check('newsroom endpoint responds', news.status === 200 && Array.isArray(news.data.articles), news);
const del = await call('dev', 'DELETE', `/users/${E2}`);
check('developer deletes user', del.status === 200, del);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
