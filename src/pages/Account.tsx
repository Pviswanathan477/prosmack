import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth, useUser } from '../lib/auth';
import { useToast } from '../lib/toast';
import { PushSettings } from '../components/PushSettings';
import { Avatar, Badge, Button, Card, CardHeader, Field, Input, PageHeader } from '../components/ui';
import { DriveConnectButton, InAppBrowserWarning } from '../components/DriveConnect';

export default function Account() {
  const user = useUser();
  const { refresh, can } = useAuth();
  const toast = useToast();
  const [params] = useSearchParams();
  const [f, setF] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const mismatch = f.confirm && f.confirm !== f.newPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    try {
      await api('/auth/change-password', { body: { currentPassword: f.currentPassword, newPassword: f.newPassword } });
      toast.success('Password changed', 'Other devices have been signed out.');
      setF({ currentPassword: '', newPassword: '', confirm: '' });
      await refresh();
    } catch (err) { toast.fromError(err, 'Could not change password'); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader eyebrow="Account" title="Account & Security" />
      {(user.mustChangePassword || params.get('first')) && (
        <div className="mb-5 flex items-center gap-3 rounded-2xl border border-crimson/20 bg-crimson-50 p-4 text-crimson">
          <ShieldAlert className="h-5 w-5 shrink-0" /><p className="text-sm font-medium">Please set a new password before continuing.</p>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center gap-4">
            <Avatar name={user.name} size={56} />
            <div>
              <p className="font-serif text-xl font-bold">{user.name}</p>
              <p className="text-sm text-obsidian/55">{user.loginId}</p>
              <div className="mt-1.5 flex gap-1.5"><Badge tone={user.role === 'developer' ? 'dark' : user.role === 'admin' ? 'red' : 'gray'}>{user.role === 'developer' ? 'Developer · Master Controller' : user.role}</Badge></div>
            </div>
          </div>
          <dl className="mt-6 grid grid-cols-2 gap-4 text-sm">
            <div><dt className="text-xs text-obsidian/45">Department</dt><dd className="font-medium">{user.department || '—'}</dd></div>
            <div><dt className="text-xs text-obsidian/45">Designation</dt><dd className="font-medium">{user.designation || '—'}</dd></div>
            <div><dt className="text-xs text-obsidian/45">Timezone</dt><dd className="font-medium">{user.timezone}</dd></div>
            <div><dt className="text-xs text-obsidian/45">Team role</dt><dd className="font-medium capitalize">{user.teamRole.replace('_', ' ')}</dd></div>
          </dl>
          {can({ admin: 'drive', employee: 'drive' }) && (
            <div className="mt-6 space-y-3 border-t border-black/[.06] pt-5">
              <p className="text-xs font-bold uppercase tracking-wider text-obsidian/50">Google Drive</p>
              <InAppBrowserWarning />
              <DriveConnectButton />
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Change password" icon={<KeyRound className="h-4 w-4" />} />
          <form onSubmit={submit} className="space-y-4 p-5">
            <Field label="Current password"><Input type="password" autoComplete="current-password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} required /></Field>
            <Field label="New password" hint="At least 6 characters"><Input type="password" autoComplete="new-password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} required minLength={6} /></Field>
            <Field label="Confirm new password" hint={mismatch ? <span className="text-crimson">Passwords don't match</span> : undefined}><Input type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} required /></Field>
            <Button type="submit" loading={busy} disabled={!!mismatch || f.newPassword.length < 6}>Update password</Button>
          </form>
        </Card>
        <div className="lg:col-span-2"><PushSettings /></div>
      </div>
    </>
  );
}
