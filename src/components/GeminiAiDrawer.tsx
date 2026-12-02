import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw, Send, Sparkles, Square, X } from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api';
import { UserAccount, UserRole } from '../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface GeminiAiDrawerProps {
  open: boolean;
  onClose: () => void;
  currentUser: UserAccount;
  activePanel: 'crm' | 'newsroom';
}

function renderFormattedText(raw: unknown): React.ReactNode {
  const safeText = typeof raw === 'string' ? raw : String(raw ?? '');
  if (!safeText) return null;
  const lines = safeText.split('\n');
  return lines.map((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={lineIdx} className="h-1.5" />;
    const isBullet = /^[-*•]\s+/.test(trimmed);
    const content = isBullet ? trimmed.replace(/^[-*•]\s+/, '') : trimmed;
    const segments = content.split(/(\*\*[^*]+\*\*)/g);
    const nodes = segments.map((seg, sIdx) =>
      seg.startsWith('**') && seg.endsWith('**') && seg.length > 4 ? (
        <strong key={sIdx} className="font-semibold text-neutral-950">
          {seg.slice(2, -2)}
        </strong>
      ) : (
        <React.Fragment key={sIdx}>{seg}</React.Fragment>
      )
    );
    return isBullet ? (
      <div key={lineIdx} className="flex gap-2 pl-1">
        <span className="text-[#E10613]" aria-hidden="true">
          •
        </span>
        <span className="flex-1">{nodes}</span>
      </div>
    ) : (
      <p key={lineIdx}>{nodes}</p>
    );
  });
}

export const GeminiAiDrawer: React.FC<GeminiAiDrawerProps> = ({
  open,
  onClose,
  currentUser,
  activePanel,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => {
    if (!open && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setLoading(false);
      setStreamingMsgId(null);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!open) return null;

  const isEmployee = currentUser?.role === UserRole.EMPLOYEE;
  const firstName = String(currentUser?.name || 'there').trim().split(/\s+/)[0] || 'there';

  const quickPrompts = isEmployee
    ? [
        'Prioritize my active tasks for today',
        'Summarize my monthly attendance hours',
        'Draft a brief 12 PM progress update from my tasks',
        'Top business opportunities in today’s Newsroom',
      ]
    : [
        'Summarize this month’s calendar attendance & hours',
        'Which projects are pending review or need attention?',
        'Compare team attendance consistency & work modes',
        'Highlight top opportunities from today’s Newsroom',
      ];

  const stopStreaming = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setLoading(false);
    setStreamingMsgId(null);
  };

  const sendPrompt = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: clean,
    };
    const nextHistory = [...messages, userMsg];
    const assistantId = `m-${Date.now() + 1}`;

    setMessages(nextHistory);
    setInput('');
    setErrorMsg(null);
    setLoading(true);
    setStreamingMsgId(null);

    const controller = new AbortController();
    abortRef.current = controller;

    const payloadMessages = nextHistory
      .filter((m) => typeof m.text === 'string' && m.text.trim().length > 0)
      .map((m) => ({ role: m.role, text: m.text }));

    try {
      const headers = new Headers({
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      });
      const token = getAuthToken();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const res = await fetch('/api/ai/chat/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          scope: activePanel,
          messages: payloadMessages,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let message = `Prosmack AI request failed (${res.status})`;
        try {
          const errData = (await res.json()) as { error?: string };
          if (errData?.error) message = errData.error;
        } catch {
          // Ignore non-JSON error body
        }
        throw new Error(message);
      }

      if (!res.body) {
        const fallback = await apiRequest<{ reply: string; model: string }>('/api/ai/chat', {
          method: 'POST',
          body: JSON.stringify({
            scope: activePanel,
            messages: payloadMessages,
          }),
        });
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'model',
            text: String(fallback?.reply || 'No response received from Prosmack AI.'),
          },
        ]);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let accumulated = '';
      let insertedAssistant = false;

      const upsertAssistantText = (nextText: string) => {
        if (!insertedAssistant) {
          insertedAssistant = true;
          setStreamingMsgId(assistantId);
          setMessages((prev) => [
            ...prev,
            {
              id: assistantId,
              role: 'model',
              text: nextText,
            },
          ]);
        } else {
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, text: nextText } : m))
          );
        }
      };

      const processBlock = (block: string) => {
        const lines = block.split('\n');
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let parsed: { delta?: string; done?: boolean; error?: string };
          try {
            parsed = JSON.parse(jsonStr) as { delta?: string; done?: boolean; error?: string };
          } catch {
            continue;
          }
          if (parsed.error) {
            throw new Error(String(parsed.error));
          }
          if (typeof parsed.delta === 'string' && parsed.delta.length > 0) {
            accumulated += parsed.delta;
            upsertAssistantText(accumulated);
          }
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (value) {
          buffer += decoder.decode(value, { stream: !done });
          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() || '';
          for (const block of blocks) {
            if (block.trim()) {
              processBlock(block);
            }
          }
        }
        if (done) {
          buffer += decoder.decode();
          if (buffer.trim()) {
            processBlock(buffer);
          }
          break;
        }
      }

      if (!accumulated.trim() && !controller.signal.aborted) {
        setErrorMsg('Prosmack AI returned an empty response. Please try again.');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach Prosmack AI.');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setLoading(false);
      setStreamingMsgId(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendPrompt(input);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-neutral-950/35 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Prosmack AI Assistant"
    >
      <div className="animate-slide-in-right flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-200/80 px-5 py-4 bg-white">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-neutral-950 text-[#FF3B47] shadow-xs">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-neutral-950">Prosmack AI</h2>
              <p className="text-[11px] text-neutral-500">
                Fast workspace assistant for CRM, attendance &amp; newsroom
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  stopStreaming();
                  setMessages([]);
                  setErrorMsg(null);
                }}
                aria-label="Clear conversation"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-950 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Prosmack AI assistant"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-950 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Conversation Body */}
        <div className="flex-1 overflow-y-auto bg-[#F7F7F9] px-5 py-5 space-y-4">
          {messages.length === 0 ? (
            <div className="space-y-4">
              <div className="studio-card rounded-2xl p-4">
                <p className="font-display text-sm font-bold text-neutral-950">
                  Hi {firstName}, how can Prosmack AI help?
                </p>
                <p className="mt-1 text-xs leading-relaxed text-neutral-600">
                  Ask questions about active projects, calendar-wise attendance hours, daily 12 PM progress reports, or Prosmack Intelligence Newsroom opportunities.
                </p>
              </div>

              <div className="space-y-2">
                <p className="px-1 text-[11px] font-semibold text-neutral-500">Suggested Prompts</p>
                {quickPrompts.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    onClick={() => sendPrompt(qp)}
                    className="studio-card block w-full rounded-xl px-4 py-3 text-left text-xs font-medium text-neutral-800 hover:border-[#E10613]/60 hover:text-[#E10613] transition-colors cursor-pointer"
                  >
                    {qp}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-4 py-3 text-xs leading-relaxed space-y-1.5 ${
                    msg.role === 'user'
                      ? 'bg-[#E10613] text-white shadow-[0_2px_8px_rgba(225,6,19,0.2)]'
                      : 'studio-card text-neutral-800'
                  }`}
                >
                  {msg.role === 'model' ? renderFormattedText(msg.text) : String(msg.text ?? '')}
                </div>
              </div>
            ))
          )}

          {loading && !streamingMsgId && (
            <div className="flex justify-start">
              <div className="studio-card inline-flex items-center gap-2 rounded-2xl px-4 py-3 text-xs text-neutral-600">
                <Sparkles className="h-3.5 w-3.5 animate-pulse text-[#E10613]" />
                <span>Prosmack AI is responding...</span>
              </div>
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[#E10613]/40 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B5000E]"
            >
              {errorMsg}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Input Footer */}
        <form onSubmit={handleSubmit} className="border-t border-neutral-200/80 bg-white p-4">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Prosmack AI about CRM, attendance, or news..."
              aria-label="Ask Prosmack AI"
              disabled={loading}
              className="flex-1 min-h-[44px] rounded-xl border border-neutral-300 bg-[#FAFAFB] px-3.5 py-2 text-xs text-neutral-950 focus:border-[#E10613] focus:bg-white focus:outline-none transition-colors"
            />
            {loading ? (
              <button
                type="button"
                onClick={stopStreaming}
                aria-label="Stop Prosmack AI response"
                className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-[#E10613]/30 bg-[#FEF2F2] text-[#E10613] hover:bg-[#E10613] hover:text-white transition-colors cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim()}
                aria-label="Send message to Prosmack AI"
                className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl bg-[#E10613] text-white shadow-[0_2px_8px_rgba(225,6,19,0.22)] hover:bg-[#B5000E] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
