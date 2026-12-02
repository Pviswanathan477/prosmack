// In-memory session token (never persisted to localStorage or sessionStorage)
let activeToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeToken = token;
}

export function getAuthToken(): string | null {
  return activeToken;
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
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData?.error) message = errData.error;
    } catch {
      // Ignore parse failure
    }
    throw new Error(message);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function downloadAuthenticatedReport(format: 'csv' | 'json'): Promise<void> {
  const headers = new Headers();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  const res = await fetch(`/api/reports/export?format=${format}`, { headers });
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
  }
  const params = new URLSearchParams({ month: monthKey, userId });
  const res = await fetch(`/api/attendance/calendar/export?${params.toString()}`, { headers });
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

  const openSocket = () => {
    if (closedByUser) return;
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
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
      if (!closedByUser) {
        retryTimer = setTimeout(openSocket, 3500);
      }
    };
  };

  openSocket();

  return () => {
    closedByUser = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (ws) ws.close();
  };
}
