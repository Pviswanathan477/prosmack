import { useEffect, useState } from 'react';
import { Activity, Bot, ChevronLeft, ChevronRight, Database, Search, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useAsync } from '../lib/useAsync';
import { useToast } from '../lib/toast';
import { fmtDateTime } from '../lib/format';
import { Badge, Card, CardHeader, Input, PageHeader, Spinner, Toggle } from '../components/ui';
import { ADMIN_FEATURES, EMPLOYEE_FEATURES, type FeatureFlags } from '../../shared/types';

export default function DevConsole() {
  const { features, refresh, ai } = useAuth();
  const toast = useToast();
  const [flags, setFlags] = useState<FeatureFlags | null>(features);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { const t = setTimeout(() => { setQuery(q); setPage(0); }, 300); return () => clearTimeout(t); }, [q]);
  const logs = useAsync(() => api<{ logs: any[]; total: number }>(`/audit?limit=25&offset=${page * 25}&q=${encodeURIComponent(query)}`), [page, query]);
  useEffect(() => { void api<{ features: FeatureFlags }>('/settings/features').then((r) => setFlags(r.features)); }, []);

  const toggle = async (group: 'admin' | 'employee', key: string, value: boolean) => {
    if (!flags) return;
    const prev = flags;
    setFlags({ ...flags, [group]: { ...flags[group], [key]: value } } as FeatureFlags);
    try { await api('/settings/features', { method: 'PUT', body: { [group]: { [key]: value } } }); toast.success(`${group === 'admin' ? 'Admin' : 'Employee'} · ${key} ${value ? 'enabled' : 'disabled'}`); void refresh(); void logs.reload(); }
    catch (e) { setFlags(prev); toast.fromError(e); }
  };

  const Group = ({ group, defs, title }: { group: 'admin' | 'employee'; defs: Record<string, string>; title: string }) => (
    <Card>
      <CardHeader title={title} subtitle="Changes apply instantly to every live session" icon={<SlidersHorizontal className="h-4 w-4" />} />
      {!flags ? <Spinner /> : (
        <ul className="divide-y divide-black/[.05]">
          {Object.entries(defs).map(([k, label]) => (
            <li key={k} className="flex items-center justify-between gap-3 px-5 py-1.5">
              <div className="min-w-0"><p className="text-sm font-medium">{label}</p><p className="font-mono text-[11px] text-obsidian/40">{group}.{k}</p></div>
              <Toggle label={label} checked={(flags[group] as any)[k]} onChange={(v) => toggle(group, k, v)} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );

  const pages = Math.max(1, Math.ceil((logs.data?.total ?? 0) / 25));
  return (
    <>
      <PageHeader eyebrow="Master Controller" title="Developer Console" subtitle="Live feature switches, system health and audit trail." />
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <Card className="flex items-center gap-3 p-4"><Database className="h-5 w-5 text-emerald-600" /><div><p className="text-sm font-semibold">PostgreSQL</p><p className="text-xs text-obsidian/50">Connected · persistent</p></div></Card>
        <Card className="flex items-center gap-3 p-4"><Bot className={ai.provider ? 'h-5 w-5 text-emerald-600' : 'h-5 w-5 text-amber-500'} /><div><p className="text-sm font-semibold">AI: {ai.provider ?? 'not configured'}</p><p className="text-xs text-obsidian/50">{ai.model ?? 'Set OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY'}</p></div></Card>
        <Card className="flex items-center gap-3 p-4"><ShieldCheck className="h-5 w-5 text-emerald-600" /><div><p className="text-sm font-semibold">Sessions</p><p className="text-xs text-obsidian/50">Signed HttpOnly cookies · scrypt</p></div></Card>
      </div>
      <div className="mb-5 grid gap-5 lg:grid-cols-2">
        <Group group="admin" defs={ADMIN_FEATURES} title="Admin features" />
        <Group group="employee" defs={EMPLOYEE_FEATURES} title="Employee features" />
      </div>
      <Card>
        <CardHeader title="System audit logs" subtitle={`${logs.data?.total ?? 0} events`} icon={<Activity className="h-4 w-4" />} action={
          <div className="relative w-full sm:w-64"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-obsidian/35" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter action, user, target" className="pl-9" /></div>
        } />
        {logs.loading && !logs.data ? <Spinner /> : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-gallery/60 text-left text-[11px] font-bold uppercase tracking-wider text-obsidian/50"><tr><th className="px-4 py-3">Time</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Target</th><th className="px-4 py-3">Details</th><th className="px-4 py-3">IP</th></tr></thead>
              <tbody className="divide-y divide-black/[.05]">
                {logs.data?.logs.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-xs text-obsidian/55">{fmtDateTime(l.createdAt)}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{l.actorLogin ?? 'system'}</td>
                    <td className="px-4 py-2.5"><Badge tone={String(l.action).includes('failed') || String(l.action).includes('delete') ? 'red' : String(l.action).startsWith('auth') ? 'blue' : 'gray'}>{l.action}</Badge></td>
                    <td className="max-w-[200px] truncate px-4 py-2.5">{l.target ?? '—'}</td>
                    <td className="max-w-[260px] truncate px-4 py-2.5 font-mono text-[11px] text-obsidian/50">{Object.keys(l.meta ?? {}).length ? JSON.stringify(l.meta) : ''}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-obsidian/45">{l.ip ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-end gap-2 border-t border-black/[.06] p-3">
          <span className="text-xs text-obsidian/50">Page {page + 1} / {pages}</span>
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 disabled:opacity-30" aria-label="Previous page"><ChevronLeft className="h-4 w-4" /></button>
          <button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} className="flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-black/10 disabled:opacity-30" aria-label="Next page"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </Card>
    </>
  );
}
