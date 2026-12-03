import { saveSealedCheckpoint } from './workspaceCache';

let activeToken: string | null = null;
let unauthorizedHandler: ((reason: string) => void) | null = null;

export function setAuthToken(token: string | null): void {
  activeToken = token;
}

export function getAuthToken(): string | null {
  return activeToken;
}

export function setUnauthorizedHandler(handler: ((reason: string) => void) | null): void {
  unauthorizedHandler = handler;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
    headers.set('X-Prosmack-Token', activeToken);
  }

  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const rawText = await res.text();
      if (rawText) {
        try {
          const errData = JSON.parse(rawText) as { error?: string };
          if (errData?.error) message = errData.error;
        } catch {
          const stripped = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
          if (stripped && stripped.length <= 220) {
            message = stripped;
          }
        }
      }
    } catch {
      // Ignore body read failure
    }
    const isAuthEndpoint =
      path.startsWith('/api/auth/login') ||
      path.startsWith('/api/auth/setup') ||
      path.startsWith('/api/auth/me');
    if (res.status === 401 && !isAuthEndpoint && activeToken) {
      setAuthToken(null);
      unauthorizedHandler?.('Your session expired. Please sign in again to continue.');
    }
    throw new Error(message);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const jsonData = (await res.json()) as T;
    if (jsonData && typeof jsonData === 'object') {
      const maybeCheckpoint = (jsonData as { sealedCheckpoint?: unknown }).sealedCheckpoint;
      const maybeSavedAt = (jsonData as { savedAt?: unknown }).savedAt;
      if (typeof maybeCheckpoint === 'string' && typeof maybeSavedAt === 'number') {
        await saveSealedCheckpoint(maybeCheckpoint, maybeSavedAt);
      }
    }
    return jsonData;
  }
  return (await res.text()) as unknown as T;
}

export async function downloadAuthenticatedReport(format: 'csv' | 'json'): Promise<void> {
  const headers = new Headers();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
    headers.set('X-Prosmack-Token', activeToken);
  }
  const res = await fetch(`/api/reports/export?format=${format}`, {
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    throw new Error('Failed to export report.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prosmack-crm-report.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadAttendanceCalendarCsv(monthKey: string, userId = 'all'): Promise<void> {
  const headers = new Headers();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
    headers.set('X-Prosmack-Token', activeToken);
  }
  const params = new URLSearchParams({ month: monthKey, userId });
  const res = await fetch(`/api/attendance/calendar/export?${params.toString()}`, {
    credentials: 'same-origin',
    headers,
  });
  if (!res.ok) {
    let message = 'Failed to export attendance calendar report.';
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData?.error) message = errData.error;
    } catch {
      // Ignore parse failure
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `prosmack-attendance-${monthKey}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export interface WsEventMessage {
  type: string;
  payload: unknown;
  timestamp: string;
}

export function connectRealtimeSocket(
  token: string,
  onEvent: (event: WsEventMessage) => void
): () => void {
  let closedByUser = false;
  let ws: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let hasOpenedOnce = false;
  let failedAttempts = 0;
  const MAX_INITIAL_RETRIES = 2;

  const openSocket = () => {
    if (closedByUser) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      return;
    }

    ws.onopen = () => {
      hasOpenedOnce = true;
      failedAttempts = 0;
      ws?.send(JSON.stringify({ type: 'auth', token }));
    };

    ws.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as WsEventMessage;
        onEvent(parsed);
      } catch {
        // Ignore non-JSON frames
      }
    };

    ws.onclose = () => {
      if (closedByUser) return;
      if (!hasOpenedOnce) {
        failedAttempts += 1;
        if (failedAttempts > MAX_INITIAL_RETRIES) return;
      }
      retryTimer = setTimeout(openSocket, 3500);
    };
  };

  openSocket();

  return () => {
    closedByUser = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (ws) ws.close();
  };
}
