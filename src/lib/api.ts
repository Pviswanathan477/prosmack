export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

/** This bundle's deploy id. The server echoes its own in X-App-Build; a difference means a newer deploy. */
export const APP_BUILD: string = __APP_BUILD__;
const buildHeaders = { 'X-Prosmack': '1', 'X-App-Build': APP_BUILD };
export function checkBuild(res: Response) {
  const server = res.headers.get('x-app-build');
  if (server && APP_BUILD !== 'dev' && server !== APP_BUILD) window.dispatchEvent(new Event('prosmack:update'));
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function api<T = any>(path: string, opts: { method?: Method; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: { ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...buildHeaders },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiError(0, 'Network error — check your connection.');
  }
  checkBuild(res);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : await res.text();
  if (!res.ok) {
    if ((data as any)?.code === 'APP_OUTDATED') window.dispatchEvent(new Event('prosmack:update'));
    if (res.status === 401 && !path.startsWith('/auth/login')) window.dispatchEvent(new Event('prosmack:unauthorized'));
    throw new ApiError(res.status, (data && typeof data === 'object' && (data as any).error) || `Request failed (${res.status})`, (data as any)?.code);
  }
  return data as T;
}

/** Authenticated file download (cookie-based) that preserves the server filename. */
export async function download(path: string) {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin' });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, j.error || 'Download failed');
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') || '';
  const name = /filename="?([^"]+)"?/.exec(cd)?.[1] || 'export';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Stream a text/plain response (AI Copilot). */
export async function streamText(path: string, body: unknown, onChunk: (t: string) => void, signal?: AbortSignal) {
  const res = await fetch(`/api${path}`, {
    method: 'POST', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json', ...buildHeaders }, body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(res.status, j.error || 'AI request failed');
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onChunk(dec.decode(value, { stream: true }));
  }
}
