import { useEffect, useMemo, useState } from 'react';
import { Download, ExternalLink, FileArchive, FileText, Globe, Loader2 } from 'lucide-react';
import { Button, Modal, Tabs } from './ui';
import { downloadDriveBlob, driveToken } from '../lib/drive';
import { bytes, cx } from '../lib/format';

export interface ViewerFile { name: string; mimeType?: string; driveId?: string; webViewLink?: string; blob?: Blob }

type Kind = 'image' | 'pdf' | 'audio' | 'video' | 'docx' | 'xlsx' | 'zip' | 'text' | 'google' | 'other';

export function detectKind(name: string, mime = ''): Kind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mime.startsWith('application/vnd.google-apps.')) return 'google';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'].includes(ext)) return 'image';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(ext)) return 'audio';
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'ogv'].includes(ext)) return 'video';
  if (ext === 'docx' || mime.includes('wordprocessingml')) return 'docx';
  if (['xlsx', 'xlsm'].includes(ext) || mime.includes('spreadsheetml')) return 'xlsx';
  if (ext === 'zip' || mime.includes('zip')) return 'zip';
  if (mime.startsWith('text/') || ['txt', 'csv', 'md', 'json', 'log', 'xml', 'html', 'css', 'js', 'ts'].includes(ext)) return 'text';
  return 'other';
}

function NativeView({ blob, name, mime }: { blob: Blob; name: string; mime?: string }) {
  const kind = detectKind(name, mime || blob.type);
  const url = useMemo(() => URL.createObjectURL(blob), [blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [html, setHtml] = useState<string | null>(null);
  const [sheets, setSheets] = useState<{ sheet: string; data: unknown[][] }[] | null>(null);
  const [sheetIdx, setSheetIdx] = useState(0);
  const [entries, setEntries] = useState<{ name: string; size: number; dir: boolean }[] | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setErr(null);
    (async () => {
      try {
        if (kind === 'docx') {
          const mammoth = await import('mammoth');
          const r = await mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
          if (alive) setHtml(r.value || '<p><em>Empty document</em></p>');
        } else if (kind === 'xlsx') {
          const { default: readXlsxFile } = await import('read-excel-file/browser');
          const s = await readXlsxFile(blob);
          if (alive) setSheets(s.map((x: any) => ({ sheet: x.sheet, data: (x.data as unknown[][]).slice(0, 500) })));
        } else if (kind === 'zip') {
          const JSZip = (await import('jszip')).default;
          const z = await JSZip.loadAsync(blob);
          const list: { name: string; size: number; dir: boolean }[] = [];
          z.forEach((p, f) => list.push({ name: p, dir: f.dir, size: (f as any)._data?.uncompressedSize ?? 0 }));
          if (alive) setEntries(list.slice(0, 1000));
        } else if (kind === 'text') {
          const t = await blob.slice(0, 500_000).text();
          if (alive) setText(t);
        }
      } catch (e) { if (alive) setErr((e as Error).message || 'Preview failed'); }
    })();
    return () => { alive = false; };
  }, [blob, kind]);

  if (err) return <p className="rounded-xl bg-crimson-50 p-4 text-sm text-crimson">Could not preview this file: {err}</p>;
  switch (kind) {
    case 'image': return <img src={url} alt={name} className="mx-auto max-h-[70vh] rounded-xl object-contain" />;
    case 'pdf': return <iframe title={name} src={url} className="h-[70vh] w-full rounded-xl border border-black/10" />;
    case 'audio': return <audio controls src={url} className="w-full" />;
    case 'video': return <video controls src={url} className="max-h-[70vh] w-full rounded-xl bg-black" />;
    case 'docx':
      return html === null ? <Loading /> : (
        // Rendered in a sandboxed iframe (no scripts) so document HTML can never touch the app.
        <iframe title={name} sandbox="" className="h-[70vh] w-full rounded-xl border border-black/10 bg-white"
          srcDoc={`<!doctype html><meta charset="utf-8"><style>body{font:15px/1.6 Georgia,serif;max-width:760px;margin:24px auto;padding:0 20px;color:#0D0E12}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:4px 8px}</style>${html}`} />
      );
    case 'xlsx':
      return !sheets ? <Loading /> : (
        <div>
          {sheets.length > 1 && <div className="mb-3"><Tabs value={String(sheetIdx)} onChange={(v) => setSheetIdx(Number(v))} items={sheets.map((s, i) => ({ value: String(i), label: s.sheet }))} /></div>}
          <div className="max-h-[65vh] overflow-auto rounded-xl border border-black/10">
            <table className="min-w-full text-xs">
              <tbody>
                {(sheets[sheetIdx]?.data ?? []).map((row, r) => (
                  <tr key={r} className={r === 0 ? 'bg-gallery font-semibold' : 'odd:bg-white even:bg-gallery/40'}>
                    <td className="sticky left-0 border-r border-black/5 bg-gallery px-2 py-1 text-obsidian/40">{r + 1}</td>
                    {row.map((c, i) => <td key={i} className="whitespace-nowrap border-r border-black/5 px-2 py-1">{c instanceof Date ? c.toLocaleDateString() : String(c ?? '')}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    case 'zip':
      return !entries ? <Loading /> : (
        <ul className="max-h-[65vh] divide-y divide-black/5 overflow-auto rounded-xl border border-black/10 text-sm">
          {entries.map((e) => (
            <li key={e.name} className="flex items-center gap-2 px-3 py-2">
              <FileArchive className={cx('h-4 w-4 shrink-0', e.dir ? 'text-amber-500' : 'text-obsidian/40')} />
              <span className="min-w-0 flex-1 truncate">{e.name}</span>
              {!e.dir && <span className="text-xs text-obsidian/40">{bytes(e.size)}</span>}
            </li>
          ))}
        </ul>
      );
    case 'text': return text === null ? <Loading /> : <pre className="max-h-[65vh] overflow-auto whitespace-pre-wrap rounded-xl bg-gallery p-4 text-xs">{text}</pre>;
    default:
      return (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <FileText className="h-10 w-10 text-obsidian/30" />
          <p className="text-sm text-obsidian/60">No in-app preview for this file type.</p>
        </div>
      );
  }
}

const Loading = () => <div className="flex items-center justify-center gap-2 py-16 text-sm text-obsidian/50"><Loader2 className="h-5 w-5 animate-spin" /> Preparing preview…</div>;

export function DocViewer({ file, onClose }: { file: ViewerFile | null; onClose: () => void }) {
  const [mode, setMode] = useState<'drive' | 'native'>('drive');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const kind = file ? detectKind(file.name, file.mimeType) : 'other';
  const nativeCapable = kind !== 'google' && kind !== 'other';

  useEffect(() => {
    setBlob(file?.blob ?? null); setErr(null);
    setMode(file?.blob ? 'native' : file?.driveId && ['docx', 'xlsx', 'zip'].includes(kind) && driveToken() ? 'native' : 'drive');
  }, [file, kind]);

  useEffect(() => {
    if (!file?.driveId || mode !== 'native' || blob) return;
    if (!driveToken()) { setErr('Connect Google Drive to load the file natively.'); return; }
    setLoading(true);
    downloadDriveBlob(file.driveId).then(setBlob).catch((e) => setErr(e.message)).finally(() => setLoading(false));
  }, [file, mode, blob]);

  const save = () => {
    if (!blob || !file) return;
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = u; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  };

  return (
    <Modal open={!!file} onClose={onClose} wide title={file?.name ?? ''} footer={
      <>
        {file?.webViewLink && <a href={file.webViewLink} target="_blank" rel="noopener noreferrer"><Button variant="outline" icon={<ExternalLink className="h-4 w-4" />}>Open in Drive</Button></a>}
        {blob && <Button variant="dark" icon={<Download className="h-4 w-4" />} onClick={save}>Download</Button>}
      </>
    }>
      {file && (
        <div>
          {file.driveId && nativeCapable && (
            <div className="mb-3">
              <Tabs value={mode} onChange={setMode} items={[{ value: 'drive', label: <span className="inline-flex items-center gap-1.5"><Globe className="h-3.5 w-3.5" />Drive preview</span> }, { value: 'native', label: 'In-app viewer' }]} />
            </div>
          )}
          {mode === 'drive' && file.driveId ? (
            <iframe title={file.name} src={`https://drive.google.com/file/d/${encodeURIComponent(file.driveId)}/preview`} className="h-[70vh] w-full rounded-xl border border-black/10" allow="autoplay" />
          ) : err ? <p className="rounded-xl bg-crimson-50 p-4 text-sm text-crimson">{err}</p>
            : loading || !blob ? <Loading /> : <NativeView blob={blob} name={file.name} mime={file.mimeType} />}
        </div>
      )}
    </Modal>
  );
}
