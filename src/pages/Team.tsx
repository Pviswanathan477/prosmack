import { useState } from 'react';
import { Ban, CheckCircle2, FolderPlus, KeyRound, MoreHorizontal, Pencil, Plus, Search, Trash2, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { ensureEmployeeFolder, isDriveConnected } from '../lib/drive';
import { fmtDate } from '../lib/format';
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Spinner, Tabs } from '../components/ui';
import { DriveConnectButton } from '../components/DriveConnect';
import type { PublicUser } from '../../shared/types';

const TZ = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];
const TEAM_ROLE_LABEL = { member: 'Member', team_lead: 'Team Lead', team_manager: 'Team Manager' } as const;

export default function Team() {
  const me = useUser();
  const { can } = useAuth();
  const toast = useToast();
  const isDev = me.role === 'developer';
  const allowed = isDev || can({ admin: 'manageEmployees' });
  const list = useAsync(() => (allowed ? api<{ users: PublicUser[] }>('/users') : Promise.resolve({ users: [] })), [allowed]);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'admin' | 'employee' | 'suspended'>('all');
  const [editing, setEditing] = useState<PublicUser | 'new' | null>(null);
  const [resetting, setResetting] = useState<PublicUser | null>(null);
  const [menu, setMenu] = useState<string | null>(null);

  if (!allowed) return <Card><Empty icon={<Users className="h-5 w-5" />} title="Employee management is disabled" message="The Developer has turned this feature off for Admin accounts." /></Card>;

  const users = (list.data?.users ?? []).filter((u) => u.id !== me.id || isDev)
    .filter((u) => tab === 'all' || (tab === 'suspended' ? u.status === 'suspended' : u.role === tab))
    .filter((u) => !q || `${u.name} ${u.loginId} ${u.department} ${u.designation}`.toLowerCase().includes(q.toLowerCase()));

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setMenu(null);
    try { await fn(); toast.success(msg); void list.reload(); } catch (e) { toast.fromError(e); }
  };
  const createFolder = (u: PublicUser) => act(async () => {
    const id = await ensureEmployeeFolder(u.name);
    await api(`/users/${u.id}`, { method: 'PATCH', body: { driveFolderId: id } });
  }, 'Drive folder ready');

  return (
    <>
      <PageHeader eyebrow={isDev ? 'Master Controller' : 'Operations'} title={isDev ? 'Accounts' : 'Employees'}
        subtitle={isDev ? 'Create, edit, suspend and delete Admin & Employee accounts.' : 'Create and manage employee accounts.'}
        actions={<><DriveConnectButton compact /><Button icon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>{isDev ? 'New account' : 'New employee'}</Button></>} />

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'all', label: 'All' }, ...(isDev ? [{ value: 'admin' as const, label: 'Admins' }] : []), { value: 'employee', label: 'Employees' }, { value: 'suspended', label: 'Suspended' }]} />
        <div className="relative sm:w-72">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-obsidian/35" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" className="pl-10" />
        </div>
      </div>

      {list.error ? <ErrorNote error={list.error} onRetry={list.reload} /> : list.loading && !list.data ? <Spinner /> : !users.length ? <Card><Empty icon={<Users className="h-5 w-5" />} title="No accounts match" /></Card> : (
        <Card className="divide-y divide-black/[.05]">
          {users.map((u) => {
            const manageable = u.role !== 'developer' && u.id !== me.id && (isDev || u.role === 'employee');
            return (
              <div key={u.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
                <Avatar name={u.name} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold">{u.name}</p>
                    <Badge tone={u.role === 'developer' ? 'dark' : u.role === 'admin' ? 'red' : 'gray'}>{u.role}</Badge>
                    {u.teamRole !== 'member' && <Badge tone="violet">{TEAM_ROLE_LABEL[u.teamRole]}</Badge>}
                    {u.status === 'suspended' && <Badge tone="amber">Suspended</Badge>}
                  </div>
                  <p className="truncate text-xs text-obsidian/50">{u.loginId} · {[u.designation, u.department].filter(Boolean).join(', ') || '—'}{u.role === 'employee' ? ` · ${u.activeTasks ?? 0}/3 active` : ''}</p>
                </div>
                <p className="hidden text-xs text-obsidian/45 md:block">Last login {u.lastLoginAt ? fmtDate(u.lastLoginAt) : 'never'}</p>
                {manageable && (
                  <div className="relative">
                    <button onClick={() => setMenu(menu === u.id ? null : u.id)} className="flex h-11 w-11 items-center justify-center rounded-xl hover:bg-gallery" aria-label={`Actions for ${u.name}`}><MoreHorizontal className="h-5 w-5" /></button>
                    {menu === u.id && (
                      <>
                        <div className="fixed inset-0 z-30" onClick={() => setMenu(null)} />
                        <div className="absolute right-0 z-40 mt-1 w-56 rounded-2xl border border-black/5 bg-white p-1.5 shadow-xl animate-in">
                          <MenuItem icon={Pencil} onClick={() => { setMenu(null); setEditing(u); }}>Edit details</MenuItem>
                          <MenuItem icon={KeyRound} onClick={() => { setMenu(null); setResetting(u); }}>Reset password</MenuItem>
                          {u.role === 'employee' && isDriveConnected() && <MenuItem icon={FolderPlus} onClick={() => createFolder(u)}>{u.driveFolderId ? 'Re-link Drive folder' : 'Create Drive folder'}</MenuItem>}
                          {u.status === 'active'
                            ? <MenuItem icon={Ban} onClick={() => act(() => api(`/users/${u.id}`, { method: 'PATCH', body: { status: 'suspended' } }), `${u.name} suspended`)}>Suspend</MenuItem>
                            : <MenuItem icon={CheckCircle2} onClick={() => act(() => api(`/users/${u.id}`, { method: 'PATCH', body: { status: 'active' } }), `${u.name} reactivated`)}>Reactivate</MenuItem>}
                          <MenuItem icon={Trash2} danger onClick={() => { if (confirm(`Delete ${u.name}? Their tasks, reports and attendance will be removed.`)) void act(() => api(`/users/${u.id}`, { method: 'DELETE' }), 'Account deleted'); }}>Delete</MenuItem>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {editing && <UserModal user={editing === 'new' ? null : editing} isDev={isDev} onClose={() => setEditing(null)} onSaved={list.reload} />}
      {resetting && <ResetModal user={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}

function MenuItem({ icon: I, children, onClick, danger }: { icon: typeof Pencil; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return <button onClick={onClick} className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-sm ${danger ? 'text-crimson hover:bg-crimson-50' : 'hover:bg-gallery'}`}><I className="h-4 w-4" />{children}</button>;
}

function UserModal({ user, isDev, onClose, onSaved }: { user: PublicUser | null; isDev: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: user?.name ?? '', loginId: user?.loginId ?? '', email: user?.email ?? '', password: '', role: user?.role ?? 'employee',
    department: user?.department ?? '', designation: user?.designation ?? '', teamRole: user?.teamRole ?? 'member', timezone: user?.timezone ?? 'Asia/Kolkata', mustChangePassword: true,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      if (user) {
        const { loginId, password, mustChangePassword, ...rest } = f; void loginId; void password; void mustChangePassword;
        await api(`/users/${user.id}`, { method: 'PATCH', body: isDev ? rest : { ...rest, role: undefined } });
        toast.success('Account updated');
      } else {
        const r = await api<{ user: PublicUser }>('/users', { body: f });
        toast.success('Account created', `Login ID: ${r.user.loginId}`);
        if (r.user.role === 'employee' && isDriveConnected()) {
          try {
            const id = await ensureEmployeeFolder(r.user.name);
            await api(`/users/${r.user.id}`, { method: 'PATCH', body: { driveFolderId: id } });
            toast.info('Drive folder created', `Prosmack Projects / ${r.user.name}`);
          } catch (e) { toast.fromError(e, 'Drive folder not created'); }
        }
      }
      onSaved(); onClose();
    } catch (e) { toast.fromError(e, 'Could not save'); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title={user ? `Edit ${user.name}` : 'Create account'} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>{user ? 'Save' : 'Create'}</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" className="sm:col-span-2"><Input value={f.name} onChange={set('name')} /></Field>
        {!user && <Field label="Login ID" hint="e.g. priya@prosmack"><Input value={f.loginId} onChange={set('loginId')} autoCapitalize="none" /></Field>}
        {!user && <Field label="Temporary password" hint="Min 6 characters"><Input type="text" value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>}
        {isDev && <Field label="Role"><Select value={f.role} onChange={set('role')}><option value="employee">Employee</option><option value="admin">Admin</option></Select></Field>}
        <Field label="Team role"><Select value={f.teamRole} onChange={set('teamRole')}>{Object.entries(TEAM_ROLE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Department"><Input value={f.department} onChange={set('department')} placeholder="Design, Engineering…" /></Field>
        <Field label="Designation"><Input value={f.designation} onChange={set('designation')} placeholder="UI Designer" /></Field>
        <Field label="Email (optional)"><Input type="email" value={f.email} onChange={set('email')} /></Field>
        <Field label="Timezone" hint="Used for the 12 PM reminder"><Select value={f.timezone} onChange={set('timezone')}>{[...new Set([f.timezone, ...TZ])].map((t) => <option key={t}>{t}</option>)}</Select></Field>
        {!user && <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-5 w-5 accent-crimson" checked={f.mustChangePassword} onChange={(e) => setF({ ...f, mustChangePassword: e.target.checked })} /> Require password change at first sign-in</label>}
      </div>
    </Modal>
  );
}

function ResetModal({ user, onClose }: { user: PublicUser; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [force, setForce] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Reset password · ${user.name}`} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={pw.length < 6} onClick={async () => {
      setBusy(true);
      try { await api(`/users/${user.id}/reset-password`, { body: { password: pw, mustChangePassword: force } }); toast.success('Password reset', 'All existing sessions for this user were signed out.'); onClose(); }
      catch (e) { toast.fromError(e); } finally { setBusy(false); }
    }}>Reset password</Button></>}>
      <div className="space-y-4">
        <Field label="New password" hint="Min 6 characters. Share it with the user securely."><Input value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></Field>
        <label className="flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-crimson" checked={force} onChange={(e) => setForce(e.target.checked)} /> Require change at next sign-in</label>
      </div>
    </Modal>
  );
}
