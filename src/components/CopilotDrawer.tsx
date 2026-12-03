import { useEffect, useRef, useState } from 'react';
import { Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { streamText } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Markdown } from '../lib/markdown';
import { cx } from '../lib/format';
import { Drawer, IconButton } from './ui';

interface Msg { role: 'user' | 'assistant'; content: string }

const SUGGEST = {
  crm: {
    employee: ['What should I focus on today?', 'Summarise my task progress', 'Have I submitted today’s report?'],
    manager: ['Who is available for new work?', 'Which tasks need my review?', 'Who hasn’t submitted today’s report?'],
  },
  newsroom: ['Give me today’s top 5 stories', 'Business opportunities in today’s news', 'Summarise TN politics in 3 bullets'],
};

export function CopilotDrawer({ open, onClose, workspace }: { open: boolean; onClose: () => void; workspace: 'crm' | 'newsroom' }) {
  const { user, ai } = useAuth();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs]);
  useEffect(() => { setMsgs([]); }, [workspace]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy) return;
    const next: Msg[] = [...msgs, { role: 'user', content: q }];
    setMsgs([...next, { role: 'assistant', content: '' }]);
    setInput('');
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      await streamText('/ai/chat', { workspace, messages: next }, (chunk) => {
        setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: c[c.length - 1].content + chunk }; return c; });
      }, ctrl.signal);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setMsgs((m) => { const c = [...m]; c[c.length - 1] = { role: 'assistant', content: `⚠️ ${(e as Error).message}` }; return c; });
    } finally { setBusy(false); abortRef.current = null; }
  };

  const suggestions = workspace === 'newsroom' ? SUGGEST.newsroom : user?.role === 'employee' ? SUGGEST.crm.employee : SUGGEST.crm.manager;

  return (
    <Drawer open={open} onClose={onClose} width="sm:max-w-lg" title={
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-obsidian"><Sparkles className="h-4 w-4 text-crimson" /></div>
        <div>
          <p className="text-sm font-semibold">Prosmack AI Copilot</p>
          <p className="text-[11px] text-obsidian/50">{workspace === 'crm' ? 'Office CRM workspace' : 'Intelligence Newsroom'}{ai.provider ? '' : ' · not configured'}</p>
        </div>
        {msgs.length > 0 && <IconButton label="Clear conversation" className="ml-auto" onClick={() => setMsgs([])}><Trash2 className="h-4 w-4" /></IconButton>}
      </div>
    } footer={
      <form onSubmit={(e) => { e.preventDefault(); void send(input); }} className="flex items-end gap-2 border-t border-black/[.06] p-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">
        <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={1} placeholder="Ask about your workspace…"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(input); } }}
          className="max-h-32 min-h-[44px] flex-1 resize-none rounded-xl border border-black/10 px-3.5 py-2.5 text-[15px] focus:border-obsidian focus:outline-none sm:text-sm" />
        {busy ? (
          <button type="button" onClick={() => abortRef.current?.abort()} className="flex h-11 w-11 items-center justify-center rounded-xl bg-obsidian text-white" aria-label="Stop"><Square className="h-4 w-4" /></button>
        ) : (
          <button type="submit" disabled={!input.trim()} className="flex h-11 w-11 items-center justify-center rounded-xl bg-crimson text-white disabled:opacity-40" aria-label="Send"><Send className="h-4 w-4" /></button>
        )}
      </form>
    }>
      <div className="space-y-4 p-4">
        {!msgs.length && (
          <div className="rounded-2xl bg-gallery p-5">
            <p className="font-serif text-lg font-bold">How can I help, {user?.name.split(' ')[0]}?</p>
            <p className="mt-1 text-sm text-obsidian/55">I can see your {workspace === 'crm' ? (user?.role === 'employee' ? 'tasks, schedule, shifts and reports' : 'team’s tasks, workload, shifts and reports') : 'latest newsroom headlines'}.</p>
            <div className="mt-4 flex flex-col gap-2">
              {suggestions.map((s) => (
                <button key={s} onClick={() => void send(s)} className="min-h-[44px] rounded-xl bg-white px-3 text-left text-sm font-medium ring-1 ring-black/[.06] hover:ring-obsidian/30">{s}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[88%] rounded-2xl px-4 py-2.5 text-sm', m.role === 'user' ? 'bg-obsidian text-white' : 'bg-gallery text-obsidian')}>
              {m.role === 'assistant' ? (m.content ? <Markdown text={m.content} /> : <span className="inline-flex gap-1 py-1"><span className="dot" /><span className="dot" /><span className="dot" /></span>) : m.content}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
    </Drawer>
  );
}
