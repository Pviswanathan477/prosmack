import Anthropic from '@anthropic-ai/sdk';

/**
 * Server-side AI gateway. Keys are read ONLY from environment variables and never
 * reach the browser. If several keys are set, the order is Anthropic, OpenAI, Gemini.
 */
export type Provider = 'anthropic' | 'openai' | 'gemini';
export interface ChatMsg { role: 'user' | 'assistant'; content: string; }

const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');

export function aiProvider(): Provider | null {
  if (process.env.ANTHROPIC_API_KEY) return 'anthropic';
  if (process.env.OPENAI_API_KEY) return 'openai';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

export function aiModelName(): string | null {
  const p = aiProvider();
  return p === 'anthropic' ? ANTHROPIC_MODEL : p === 'openai' ? OPENAI_MODEL : p === 'gemini' ? GEMINI_MODEL : null;
}

let anthropic: Anthropic | null = null;
function claude(): Anthropic {
  if (!anthropic) anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 55_000 });
  return anthropic;
}

type Effort = 'low' | 'medium' | 'high';

function anthropicParams(system: string, messages: ChatMsg[], maxTokens: number, effort: Effort) {
  return {
    model: ANTHROPIC_MODEL,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort },
    // Server-side refusal fallback: on a policy decline the API retries on a fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  } as any;
}

function openaiRequest(system: string, messages: ChatMsg[], maxTokens: number, opts: { stream?: boolean; json?: boolean }) {
  return fetch(`${OPENAI_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    signal: AbortSignal.timeout(55_000),
    body: JSON.stringify({
      model: OPENAI_MODEL,
      messages: [{ role: 'system', content: system }, ...messages],
      max_completion_tokens: maxTokens,
      ...(opts.stream ? { stream: true } : {}),
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    }),
  });
}

async function openaiError(res: Response): Promise<Error> {
  let detail = '';
  try { detail = ((await res.json()) as any)?.error?.message ?? ''; } catch { /* ignore */ }
  return new Error(`OpenAI error ${res.status}${detail ? `: ${detail}` : ''}`);
}

/** Read an SSE body and yield each `data:` payload (without the prefix). */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line.startsWith('data:')) yield line.slice(5).trim();
    }
  }
}

/** Stream plain text deltas. */
export async function* aiStream(system: string, messages: ChatMsg[], opts: { maxTokens?: number; effort?: Effort } = {}): AsyncGenerator<string> {
  const provider = aiProvider();
  if (!provider) throw new Error('AI is not configured');
  if (provider === 'anthropic') {
    const stream = claude().beta.messages.stream(anthropicParams(system, messages, opts.maxTokens ?? 8000, opts.effort ?? 'low'));
    for await (const event of stream as AsyncIterable<any>) {
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') yield event.delta.text as string;
    }
    const final: any = await stream.finalMessage();
    if (final?.stop_reason === 'refusal') yield '\n\n_(The assistant declined to answer this request.)_';
    return;
  }
  if (provider === 'openai') {
    const res = await openaiRequest(system, messages, opts.maxTokens ?? 8000, { stream: true });
    if (!res.ok || !res.body) throw await openaiError(res);
    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      try {
        const t = JSON.parse(data).choices?.[0]?.delta?.content;
        if (t) yield t as string;
      } catch { /* partial line */ }
    }
    return;
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
    body: JSON.stringify(geminiBody(system, messages, opts.maxTokens ?? 8000, false)),
  });
  if (!res.ok || !res.body) throw new Error(`Gemini error ${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      try {
        const j = JSON.parse(line.slice(5));
        const t = j.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '';
        if (t) yield t;
      } catch { /* partial line */ }
    }
  }
}

function geminiBody(system: string, messages: ChatMsg[], maxTokens: number, json: boolean) {
  return {
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
  };
}

/** One-shot completion; returns full text. */
export async function aiText(system: string, prompt: string, opts: { maxTokens?: number; effort?: Effort; json?: boolean } = {}): Promise<string> {
  const provider = aiProvider();
  if (!provider) throw new Error('AI is not configured');
  const messages: ChatMsg[] = [{ role: 'user', content: prompt }];
  if (provider === 'anthropic') {
    const stream = claude().beta.messages.stream(anthropicParams(system, messages, opts.maxTokens ?? 8000, opts.effort ?? 'low'));
    const msg: any = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') throw new Error('AI declined this request');
    return (msg.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  if (provider === 'openai') {
    const res = await openaiRequest(system, messages, opts.maxTokens ?? 8000, { json: !!opts.json });
    if (!res.ok) throw await openaiError(res);
    const j: any = await res.json();
    return j.choices?.[0]?.message?.content ?? '';
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY! },
    body: JSON.stringify(geminiBody(system, messages, opts.maxTokens ?? 8000, !!opts.json)),
  });
  if (!res.ok) throw new Error(`Gemini error ${res.status}`);
  const j: any = await res.json();
  return j.candidates?.[0]?.content?.parts?.map((p: any) => p.text ?? '').join('') ?? '';
}

/** Extract the first JSON object/array from model output. */
export function extractJson<T>(text: string): T | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(cleaned) as T; } catch { /* fall through */ }
  const starts = [cleaned.indexOf('{'), cleaned.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
  const end = cleaned.lastIndexOf(close);
  if (end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)) as T; } catch { return null; }
}

/** JSON completion that never throws: returns null when AI is unavailable or output is invalid. */
export async function aiJson<T>(system: string, prompt: string, opts: { maxTokens?: number; effort?: Effort } = {}): Promise<T | null> {
  if (!aiProvider()) return null;
  try {
    const text = await aiText(system + '\nRespond with valid JSON only — no prose, no markdown fences.', prompt, { ...opts, json: true });
    return extractJson<T>(text);
  } catch (e) {
    console.error('[ai] json call failed', (e as Error).message);
    return null;
  }
}
