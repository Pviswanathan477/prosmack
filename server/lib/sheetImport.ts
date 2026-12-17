import { readSheet } from 'read-excel-file/node';
import { HttpError } from './http.js';
import { gfetch } from './googleDrive.js';

/** Read a spreadsheet (uploaded .xlsx / .csv, or a Google Sheets / Drive link) into text rows. */

const MAX_ROWS = 600;
const MAX_COLS = 30;

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Excel dates/times arrive as UTC Dates (time-only cells sit on 1899-12-30). Render them as plain text. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const t = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
    if (v.getUTCFullYear() < 1901) return t;
    const d = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
    return t === '00:00' ? d : `${d} ${t}`;
  }
  return String(v).trim();
}

function tidy(rows: unknown[][]): string[][] {
  return rows
    .map((r) => r.slice(0, MAX_COLS).map(cellText))
    .filter((r) => r.some((c) => c !== ''))
    .slice(0, MAX_ROWS + 1);
}

async function fromXlsx(buf: Buffer): Promise<string[][]> {
  try { return tidy(await readSheet(buf) as unknown[][]); }
  catch { throw new HttpError(400, 'Could not read that Excel file. Save it as .xlsx or .csv and try again.'); }
}

function sheetId(url: string): { id: string; gid: string | null } | null {
  const m = url.match(/\/(?:spreadsheets\/d|file\/d)\/([a-zA-Z0-9_-]{20,})/) ?? url.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  if (!m) return null;
  const g = url.match(/[#&?]gid=(\d+)/);
  return { id: m[1], gid: g ? g[1] : null };
}

/**
 * Google link: first try the company Drive connection (works for any file that account can open),
 * then the public CSV export (works for sheets shared as "Anyone with the link").
 */
async function fromGoogle(url: string): Promise<string[][]> {
  const ref = sheetId(url);
  if (!ref) throw new HttpError(400, 'That does not look like a Google Sheets or Drive file link');
  try {
    const meta: any = await (await gfetch(`https://www.googleapis.com/drive/v3/files/${ref.id}?fields=mimeType,name&supportsAllDrives=true`)).json();
    if (meta.mimeType === 'application/vnd.google-apps.spreadsheet' && !ref.gid) {
      const res = await gfetch(`https://www.googleapis.com/drive/v3/files/${ref.id}/export?mimeType=text/csv`);
      return tidy(parseCsv(await res.text()));
    }
    if (meta.mimeType !== 'application/vnd.google-apps.spreadsheet') {
      const res = await gfetch(`https://www.googleapis.com/drive/v3/files/${ref.id}?alt=media&supportsAllDrives=true`);
      const buf = Buffer.from(await res.arrayBuffer());
      return /csv|text/.test(meta.mimeType) || /\.csv$/i.test(meta.name ?? '') ? tidy(parseCsv(buf.toString('utf8'))) : fromXlsx(buf);
    }
  } catch { /* Drive not connected or no access: fall back to the public export */ }
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${ref.id}/export?format=csv${ref.gid ? `&gid=${ref.gid}` : ''}`, { redirect: 'follow' });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || type.includes('text/html')) {
    throw new HttpError(400, 'Could not open that sheet. Share it as "Anyone with the link can view", or upload the file instead.');
  }
  return tidy(parseCsv(await res.text()));
}

export async function readSpreadsheet(input: { url?: unknown; file?: unknown; fileName?: unknown }): Promise<string[][]> {
  let rows: string[][];
  if (typeof input.url === 'string' && input.url.trim()) {
    rows = await fromGoogle(input.url.trim());
  } else if (typeof input.file === 'string' && input.file) {
    const buf = Buffer.from(input.file.replace(/^data:[^,]*,/, ''), 'base64');
    const name = typeof input.fileName === 'string' ? input.fileName : '';
    // .xlsx files are zip archives ("PK"); anything else is read as CSV text.
    const isZip = buf[0] === 0x50 && buf[1] === 0x4b;
    if (!isZip && !/\.(csv|txt)$/i.test(name) && /\.xls$/i.test(name)) throw new HttpError(400, 'Old .xls files are not supported. Save as .xlsx or .csv.');
    rows = isZip ? await fromXlsx(buf) : tidy(parseCsv(buf.toString('utf8')));
  } else {
    throw new HttpError(400, 'Paste a Google Sheets link or choose a file');
  }
  if (rows.length < 2) throw new HttpError(400, 'The sheet looks empty');
  if (rows.length > MAX_ROWS + 1) throw new HttpError(400, `Import up to ${MAX_ROWS} rows at a time`);
  return rows;
}

/** Wall-clock date + HH:MM in `tz` → the UTC instant. */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const guess = new Date(`${date}T${time}:00Z`);
  const offset = (d: Date) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(d).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - d.getTime();
  };
  const first = new Date(guess.getTime() - offset(guess));
  return new Date(guess.getTime() - offset(first));
}
