import type { IncomingMessage, ServerResponse } from 'node:http';
import type { SessionUser } from './auth.js';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export interface Ctx {
  req: IncomingMessage & { body?: unknown };
  res: ServerResponse;
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  body: any;
  ip: string;
  user: SessionUser | null;
  /** Raw request body for binary uploads (Content-Type: application/octet-stream). */
  raw?: Buffer;
  /** Set when a handler wrote its own response (streams / downloads). */
  handled?: boolean;
}

export type Handler = (ctx: Ctx) => Promise<unknown> | unknown;
interface Route { method: string; parts: string[]; handler: Handler; }

export class Router {
  private routes: Route[] = [];
  add(method: string, pattern: string, handler: Handler) {
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler });
    return this;
  }
  get(p: string, h: Handler) { return this.add('GET', p, h); }
  post(p: string, h: Handler) { return this.add('POST', p, h); }
  put(p: string, h: Handler) { return this.add('PUT', p, h); }
  patch(p: string, h: Handler) { return this.add('PATCH', p, h); }
  delete(p: string, h: Handler) { return this.add('DELETE', p, h); }

  match(method: string, path: string): { handler: Handler; params: Record<string, string> } | 'method' | null {
    const segs = path.split('/').filter(Boolean);
    let pathMatched = false;
    for (const r of this.routes) {
      if (r.parts.length !== segs.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        const p = r.parts[i];
        if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(segs[i]);
        else if (p !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method === method) return { handler: r.handler, params };
    }
    return pathMatched ? 'method' : null;
  }
}

const MAX_BODY = 1_000_000; // 1 MB — files go straight to Google Drive, never through the API.

/** Binary uploads go through the API (Vercel caps request bodies at 4.5 MB). */
export const MAX_UPLOAD = 4_000_000;

export async function readRaw(req: IncomingMessage & { body?: unknown }, max = MAX_UPLOAD): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > max) throw new HttpError(413, `File too large (max ${Math.round(max / 1_000_000)} MB)`);
    return req.body;
  }
  if (typeof req.body === 'string') return Buffer.from(req.body, 'binary');
  return new Promise<Buffer>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size <= max) chunks.push(c); // past the limit: keep draining so the client still gets a clear 413
    });
    req.on('end', () => (size > max ? reject(new HttpError(413, `File too large (max ${Math.round(max / 1_000_000)} MB)`)) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

export async function readBody(req: IncomingMessage & { body?: unknown }): Promise<any> {
  if (req.body !== undefined && req.body !== null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = '';
  if (typeof req.body === 'string') raw = req.body;
  else if (Buffer.isBuffer(req.body)) raw = req.body.toString('utf8');
  else {
    raw = await new Promise<string>((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, 'Request body too large')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON body'); }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

export function clientIp(req: IncomingMessage): string {
  const xf = req.headers['x-forwarded-for'];
  const v = Array.isArray(xf) ? xf[0] : xf;
  return (v?.split(',')[0].trim() || req.socket?.remoteAddress || '').slice(0, 64);
}

export function isHttps(req: IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  if (proto) return String(proto).split(',')[0].trim() === 'https';
  return process.env.NODE_ENV === 'production';
}

export function sendJson(res: ServerResponse, status: number, data: unknown) {
  if (res.headersSent) { res.end(); return; }
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data ?? null));
}

export function sendFile(ctx: Ctx, filename: string, contentType: string, body: string | Buffer, opts: { inline?: boolean } = {}) {
  ctx.res.statusCode = 200;
  ctx.res.setHeader('Content-Type', contentType);
  ctx.res.setHeader('Content-Disposition', `${opts.inline ? 'inline' : 'attachment'}; filename="${filename.replace(/[^\w.\-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
  ctx.res.setHeader('Cache-Control', 'no-store');
  ctx.res.end(body);
  ctx.handled = true;
}

// ── tiny validation helpers ─────────────────────────────────
export function str(v: unknown, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}): string {
  const { min = 0, max = 5000, optional = false } = opts;
  if (v === undefined || v === null || v === '') {
    if (optional) return '';
    throw new HttpError(400, `${field} is required`);
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be text`);
  const s = v.trim();
  if (s.length < min) throw new HttpError(400, `${field} must be at least ${min} characters`);
  if (s.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return s;
}
export function int(v: unknown, field: string, min: number, max: number, fallback?: number): number {
  if ((v === undefined || v === null || v === '') && fallback !== undefined) return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw new HttpError(400, `${field} must be a number`);
  return Math.max(min, Math.min(max, Math.round(n)));
}
export function oneOf<T extends string>(v: unknown, field: string, allowed: readonly T[], fallback?: T): T {
  if ((v === undefined || v === null || v === '') && fallback !== undefined) return fallback;
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}`);
  return v as T;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v: unknown, field: string): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new HttpError(400, `${field} is invalid`);
  return v.toLowerCase();
}
export function isUuid(v: unknown): v is string { return typeof v === 'string' && UUID_RE.test(v); }
export function dateStr(v: unknown, field: string, optional = false): string | null {
  if ((v === undefined || v === null || v === '') && optional) return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z'))) throw new HttpError(400, `${field} must be a date (YYYY-MM-DD)`);
  return v;
}
export function monthStr(v: unknown, fallback: string): string {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) throw new HttpError(400, 'month must be YYYY-MM');
  return v;
}
