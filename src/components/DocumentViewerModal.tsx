import React, { useCallback, useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import type JSZip from 'jszip';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Paperclip,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PdfCanvasViewer } from './PdfCanvasViewer';
import { getAuthToken } from '../lib/api';
import {
  fetchDriveFileBlob,
  getActiveDriveToken,
  signInWithGoogleDrive,
} from '../lib/googleDrive';
import { TaskAttachment } from '../types';
import {
  buildGoogleDrivePreviewUrl,
  classifyDocumentViewerKind,
  DocumentViewerKind,
  formatFileSize,
  getFileTypeBadge,
} from '../utils/driveHelpers';

interface DocumentViewerModalProps {
  attachments: TaskAttachment[];
  initialIndex: number;
  taskTitle?: string;
  onClose: () => void;
  onToast?: (message: string, tone?: 'info' | 'error') => void;
}

interface ZipEntryItem {
  name: string;
  dir: boolean;
  sizeBytes: number;
  compressedBytes: number;
}

interface SpreadsheetData {
  sheetNames: string[];
  rowsBySheet: Record<string, string[][]>;
}

interface ZipInlinePreview {
  entryName: string;
  kind: DocumentViewerKind;
  blobUrl?: string;
  pdfBuffer?: ArrayBuffer;
  textContent?: string;
  docxHtml?: string;
  spreadsheet?: SpreadsheetData;
}

async function parseSpreadsheetBuffer(arrayBuffer: ArrayBuffer): Promise<SpreadsheetData> {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(arrayBuffer, { type: 'array' });
  const rowsBySheet: Record<string, string[][]> = {};
  for (const name of wb.SheetNames) {
    const sheet = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });
    rowsBySheet[name] = rows.slice(0, 500).map((row) =>
      Array.isArray(row) ? row.slice(0, 60).map((cell) => String(cell ?? '')) : []
    );
  }
  return {
    sheetNames: wb.SheetNames,
    rowsBySheet,
  };
}

export const DocumentViewerModal: React.FC<DocumentViewerModalProps> = ({
  attachments,
  initialIndex,
  taskTitle,
  onClose,
  onToast,
}) => {
  const [activeIndex, setActiveIndex] = useState(() =>
    Math.max(0, Math.min(initialIndex, Math.max(0, attachments.length - 1)))
  );
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsDriveSignIn, setNeedsDriveSignIn] = useState(false);
  const [useDriveIframeFallback, setUseDriveIframeFallback] = useState(false);

  // Rendered viewer payload states
  const [blobData, setBlobData] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [pdfBuffer, setPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [docxHtml, setDocxHtml] = useState<string | null>(null);
  const [spreadsheet, setSpreadsheet] = useState<SpreadsheetData | null>(null);
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [zipEntries, setZipEntries] = useState<ZipEntryItem[]>([]);
  const [zipArchiveRef, setZipArchiveRef] = useState<JSZip | null>(null);
  const [zipPreview, setZipPreview] = useState<ZipInlinePreview | null>(null);
  const [zipPreviewBusy, setZipPreviewBusy] = useState(false);
  const [zoomPercent, setZoomPercent] = useState(100);
  const [reloadTick, setReloadTick] = useState(0);

  const attachment = attachments[activeIndex];
  const viewerKind = useMemo(
    () => (attachment ? classifyDocumentViewerKind(attachment.fileName, attachment.mimeType) : 'binary'),
    [attachment]
  );
  const drivePreviewUrl = useMemo(
    () => (attachment?.driveFileId ? buildGoogleDrivePreviewUrl(attachment.driveFileId) : null),
    [attachment]
  );

  // Clean up object URLs on unmount or switch
  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  useEffect(() => {
    return () => {
      if (zipPreview?.blobUrl) URL.revokeObjectURL(zipPreview.blobUrl);
    };
  }, [zipPreview]);

  // Keyboard navigation (Escape to close, Left/Right to switch documents)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowLeft' && activeIndex > 0) {
        setActiveIndex((idx) => Math.max(0, idx - 1));
      } else if (e.key === 'ArrowRight' && activeIndex < attachments.length - 1) {
        setActiveIndex((idx) => Math.min(attachments.length - 1, idx + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, attachments.length, onClose]);

  const loadAttachment = useCallback(async () => {
    if (!attachment) return;
    setLoading(true);
    setErrorMsg(null);
    setNeedsDriveSignIn(false);
    setUseDriveIframeFallback(false);
    setBlobData(null);
    setPdfBuffer(null);
    setTextContent(null);
    setDocxHtml(null);
    setSpreadsheet(null);
    setActiveSheet('');
    setZipEntries([]);
    setZipArchiveRef(null);
    setZipPreview(null);
    setZoomPercent(100);
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    const isDriveFile = attachment.storageProvider === 'google_drive' && Boolean(attachment.driveFileId);

    // For legacy .doc / .ppt / .pptx stored in Google Drive, embed Google Drive's inline preview directly inside the modal
    if (isDriveFile && (viewerKind === 'office_embed' || viewerKind === 'binary') && drivePreviewUrl) {
      setUseDriveIframeFallback(true);
      setLoading(false);
      return;
    }

    try {
      let blob: Blob;
      if (isDriveFile && attachment.driveFileId) {
        const token = getActiveDriveToken();
        if (!token) {
          // If Drive is not signed in, still show Google Drive's inline /preview iframe inside the app
          if (drivePreviewUrl) {
            setUseDriveIframeFallback(true);
            setNeedsDriveSignIn(true);
            setLoading(false);
            return;
          }
          setNeedsDriveSignIn(true);
          setLoading(false);
          return;
        }
        const fetched = await fetchDriveFileBlob(attachment.driveFileId);
        blob = fetched.blob;
      } else {
        const authToken = getAuthToken();
        const headers = new Headers();
        if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
        const res = await fetch(`/api/uploads/${encodeURIComponent(attachment.storedName)}`, {
          headers,
        });
        if (!res.ok) {
          throw new Error(`Unable to load file (${res.status}).`);
        }
        blob = await res.blob();
      }

      setBlobData(blob);

      if (viewerKind === 'pdf') {
        const buffer = await blob.arrayBuffer();
        setPdfBuffer(buffer);
      } else if (viewerKind === 'image' || viewerKind === 'video' || viewerKind === 'audio') {
        const url = URL.createObjectURL(blob);
        setObjectUrl(url);
      } else if (viewerKind === 'text') {
        const text = await blob.text();
        setTextContent(text.slice(0, 350000));
      } else if (viewerKind === 'docx') {
        const buffer = await blob.arrayBuffer();
        const mammothModule = await import('mammoth');
        const mammothApi = mammothModule.default || mammothModule;
        const result = await mammothApi.convertToHtml({ arrayBuffer: buffer });
        const safeHtml = DOMPurify.sanitize(result.value, {
          USE_PROFILES: { html: true },
        });
        setDocxHtml(safeHtml || '<p>Document contains no readable text content.</p>');
      } else if (viewerKind === 'spreadsheet') {
        const buffer = await blob.arrayBuffer();
        const parsed = await parseSpreadsheetBuffer(buffer);
        setSpreadsheet(parsed);
        setActiveSheet(parsed.sheetNames[0] || '');
      } else if (viewerKind === 'zip') {
        const buffer = await blob.arrayBuffer();
        const JSZipModule = await import('jszip');
        const JSZipCtor = JSZipModule.default || JSZipModule;
        const zip = await JSZipCtor.loadAsync(buffer);
        setZipArchiveRef(zip);
        const entries: ZipEntryItem[] = [];
        zip.forEach((relativePath, entry) => {
          const internal = entry as unknown as { _data?: { uncompressedSize?: number; compressedSize?: number } };
          entries.push({
            name: relativePath,
            dir: entry.dir,
            sizeBytes: Number(internal?._data?.uncompressedSize || 0),
            compressedBytes: Number(internal?._data?.compressedSize || 0),
          });
        });
        entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
        setZipEntries(entries);
      } else if (isDriveFile && drivePreviewUrl) {
        setUseDriveIframeFallback(true);
      }
    } catch (err) {
      if (isDriveFile && drivePreviewUrl) {
        setUseDriveIframeFallback(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to preview this document.');
      }
    } finally {
      setLoading(false);
    }
  }, [attachment, viewerKind, drivePreviewUrl, reloadTick]);

  useEffect(() => {
    loadAttachment();
  }, [loadAttachment]);

  const handleInspectZipEntry = async (entry: ZipEntryItem) => {
    if (!zipArchiveRef || entry.dir) return;
    const fileObj = zipArchiveRef.file(entry.name);
    if (!fileObj) return;
    setZipPreviewBusy(true);
    try {
      const kind = classifyDocumentViewerKind(entry.name, '');
      const blob = await fileObj.async('blob');
      if (zipPreview?.blobUrl) URL.revokeObjectURL(zipPreview.blobUrl);

      if (kind === 'pdf') {
        const buf = await blob.arrayBuffer();
        setZipPreview({
          entryName: entry.name,
          kind,
          pdfBuffer: buf,
        });
      } else if (kind === 'image' || kind === 'video' || kind === 'audio') {
        setZipPreview({
          entryName: entry.name,
          kind,
          blobUrl: URL.createObjectURL(blob),
        });
      } else if (kind === 'docx') {
        const buf = await blob.arrayBuffer();
        const mammothModule = await import('mammoth');
        const mammothApi = mammothModule.default || mammothModule;
        const res = await mammothApi.convertToHtml({ arrayBuffer: buf });
        setZipPreview({
          entryName: entry.name,
          kind,
          docxHtml: DOMPurify.sanitize(res.value, { USE_PROFILES: { html: true } }),
        });
      } else if (kind === 'spreadsheet') {
        const buf = await blob.arrayBuffer();
        setZipPreview({
          entryName: entry.name,
          kind,
          spreadsheet: await parseSpreadsheetBuffer(buf),
        });
      } else {
        const text = await blob.text();
        setZipPreview({
          entryName: entry.name,
          kind: 'text',
          textContent: text.slice(0, 120000),
        });
      }
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not open file inside archive.', 'error');
    } finally {
      setZipPreviewBusy(false);
    }
  };

  const handleDownload = async () => {
    if (!attachment) return;
    try {
      let targetBlob = blobData;
      if (!targetBlob) {
        if (attachment.storageProvider === 'google_drive' && attachment.driveFileId) {
          if (!getActiveDriveToken()) {
            await signInWithGoogleDrive();
          }
          const fetched = await fetchDriveFileBlob(attachment.driveFileId);
          targetBlob = fetched.blob;
        } else {
          const authToken = getAuthToken();
          const headers = new Headers();
          if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
          const res = await fetch(`/api/uploads/${encodeURIComponent(attachment.storedName)}`, { headers });
          if (!res.ok) throw new Error('Download failed.');
          targetBlob = await res.blob();
        }
      }
      const url = URL.createObjectURL(targetBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Could not download file.', 'error');
    }
  };

  const handleConnectDriveAndReload = async () => {
    try {
      await signInWithGoogleDrive();
      onToast?.('Connected to Google Drive. Loading full document preview...');
      setReloadTick((t) => t + 1);
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : 'Google Drive sign-in cancelled.', 'error');
    }
  };

  if (!attachment) return null;

  const currentSheetRows =
    spreadsheet && activeSheet ? spreadsheet.rowsBySheet[activeSheet] || [] : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-2 sm:p-5 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`In-App Document Viewer: ${attachment.fileName}`}
    >
      <div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl">
        {/* Top Viewer Toolbar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-white px-4 py-3 sm:px-5">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 text-[#E10613]">
              {viewerKind === 'image' ? (
                <ImageIcon className="h-4 w-4" />
              ) : viewerKind === 'zip' ? (
                <Archive className="h-4 w-4" />
              ) : viewerKind === 'spreadsheet' ? (
                <FileSpreadsheet className="h-4 w-4" />
              ) : viewerKind === 'pdf' || viewerKind === 'docx' ? (
                <FileText className="h-4 w-4" />
              ) : (
                <Paperclip className="h-4 w-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate font-display text-sm sm:text-base font-bold text-neutral-950">
                  {attachment.fileName}
                </h2>
                <span className="font-mono text-[11px] font-semibold text-[#E10613]">
                  {getFileTypeBadge(attachment.fileName, attachment.mimeType)}
                </span>
                <span className="text-[11px] text-neutral-500 tabular-nums">
                  {formatFileSize(attachment.sizeBytes)}
                </span>
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-neutral-500">
                <span>
                  {attachment.storageProvider === 'google_drive' ? 'Google Drive' : 'Workspace Vault'}
                </span>
                {attachment.driveParentPath && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-neutral-700">
                      <FolderOpen className="h-3 w-3 text-[#E10613]" />
                      {attachment.driveParentPath}
                    </span>
                  </>
                )}
                {taskTitle && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[220px]">{taskTitle}</span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2">
            {viewerKind === 'image' && objectUrl && (
              <div className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-1.5 py-1">
                <button
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => setZoomPercent((z) => Math.max(50, z - 25))}
                  className="rounded p-1 text-neutral-700 hover:bg-white hover:text-neutral-950 cursor-pointer"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[42px] text-center font-mono text-[11px] font-semibold text-neutral-800 tabular-nums">
                  {zoomPercent}%
                </span>
                <button
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => setZoomPercent((z) => Math.min(250, z + 25))}
                  className="rounded p-1 text-neutral-700 hover:bg-white hover:text-neutral-950 cursor-pointer"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {attachments.length > 1 && (
              <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-1.5 py-1 text-xs">
                <button
                  type="button"
                  disabled={activeIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  aria-label="Previous document"
                  className="rounded p-1 text-neutral-700 hover:bg-white disabled:opacity-35 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-[11px] font-semibold text-neutral-800 tabular-nums">
                  {activeIndex + 1} / {attachments.length}
                </span>
                <button
                  type="button"
                  disabled={activeIndex >= attachments.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(attachments.length - 1, i + 1))}
                  aria-label="Next document"
                  className="rounded p-1 text-neutral-700 hover:bg-white disabled:opacity-35 cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-800 hover:border-neutral-900 transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Download</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-600 hover:border-[#E10613] hover:text-[#E10613] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Multi-file strip when a task has multiple deliverables */}
        {attachments.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-neutral-200 bg-neutral-50 px-4 py-2">
            {attachments.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  idx === activeIndex
                    ? 'bg-neutral-950 text-white'
                    : 'bg-white border border-neutral-200 text-neutral-700 hover:border-[#E10613]'
                }`}
              >
                <span className="font-mono text-[10px] opacity-75">
                  {getFileTypeBadge(item.fileName, item.mimeType)}
                </span>
                <span className="max-w-[160px] truncate">{item.fileName}</span>
              </button>
            ))}
          </div>
        )}

        {/* Drive Sign-In Helper Banner if viewing Drive file while disconnected */}
        {needsDriveSignIn && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 bg-[#FEF2F2]/60 px-4 py-2 text-xs">
            <span className="text-neutral-800">
              Sign in with Google Drive for direct high-speed file inspection (ZIP extraction, Excel tabs &amp; private shared files).
            </span>
            <button
              type="button"
              onClick={handleConnectDriveAndReload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#E10613] px-3 py-1 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span>Sign in with Google</span>
            </button>
          </div>
        )}

        {/* Main In-App Document Viewport */}
        <div className="relative flex-1 overflow-auto bg-neutral-100/80">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-neutral-600">
              <Loader2 className="h-7 w-7 animate-spin text-[#E10613]" />
              <p className="text-xs font-semibold">Loading "{attachment.fileName}" inside viewer...</p>
            </div>
          ) : errorMsg ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <p className="text-sm font-semibold text-neutral-950">{errorMsg}</p>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E10613] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download File Instead</span>
              </button>
            </div>
          ) : useDriveIframeFallback && drivePreviewUrl ? (
            <iframe
              src={drivePreviewUrl}
              title={`Preview of ${attachment.fileName}`}
              className="h-full w-full border-0 bg-white"
              allow="autoplay"
            />
          ) : viewerKind === 'image' && objectUrl ? (
            <div className="flex min-h-full items-center justify-center p-6">
              <img
                src={objectUrl}
                alt={attachment.fileName}
                style={{ width: `${zoomPercent}%`, maxWidth: zoomPercent <= 100 ? '100%' : 'none' }}
                className="rounded-xl border border-neutral-200 bg-white object-contain shadow-sm"
              />
            </div>
          ) : viewerKind === 'pdf' && pdfBuffer ? (
            <PdfCanvasViewer data={pdfBuffer} fileName={attachment.fileName} />
          ) : viewerKind === 'video' && objectUrl ? (
            <div className="flex h-full items-center justify-center bg-neutral-950 p-4">
              <video
                src={objectUrl}
                controls
                className="max-h-full max-w-full rounded-xl shadow-lg"
              />
            </div>
          ) : viewerKind === 'audio' && objectUrl ? (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-8">
              <div className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-xs text-center w-full max-w-md">
                <p className="font-display text-sm font-bold text-neutral-950">{attachment.fileName}</p>
                <p className="mt-1 text-xs text-neutral-500">{formatFileSize(attachment.sizeBytes)}</p>
                <audio src={objectUrl} controls className="mt-4 w-full" />
              </div>
            </div>
          ) : viewerKind === 'docx' && docxHtml !== null ? (
            <div className="mx-auto my-6 max-w-4xl rounded-2xl border border-neutral-200 bg-white p-6 sm:p-10 shadow-xs">
              <div
                className="prose prose-sm max-w-none text-neutral-900 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-neutral-200 [&_td]:p-2 [&_th]:border [&_th]:border-neutral-200 [&_th]:bg-neutral-50 [&_th]:p-2"
                dangerouslySetInnerHTML={{ __html: docxHtml }}
              />
            </div>
          ) : viewerKind === 'spreadsheet' && spreadsheet ? (
            <div className="flex h-full flex-col bg-white">
              {spreadsheet.sheetNames.length > 0 && (
                <div className="flex items-center gap-1 overflow-x-auto border-b border-neutral-200 bg-neutral-50 px-4 py-2">
                  {spreadsheet.sheetNames.map((sheetName) => (
                    <button
                      key={sheetName}
                      type="button"
                      onClick={() => setActiveSheet(sheetName)}
                      className={`rounded-md px-3 py-1 text-xs font-semibold whitespace-nowrap cursor-pointer ${
                        activeSheet === sheetName
                          ? 'bg-[#E10613] text-white'
                          : 'bg-white border border-neutral-200 text-neutral-700 hover:border-neutral-900'
                      }`}
                    >
                      {sheetName}
                    </button>
                  ))}
                  <span className="ml-auto text-[11px] text-neutral-500 tabular-nums">
                    {currentSheetRows.length} row(s)
                  </span>
                </div>
              )}
              <div className="flex-1 overflow-auto">
                {currentSheetRows.length === 0 ? (
                  <p className="p-8 text-center text-xs text-neutral-500">This worksheet is empty.</p>
                ) : (
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="sticky top-0 bg-neutral-100 text-neutral-800">
                      <tr>
                        <th className="w-10 border border-neutral-200 px-2.5 py-2 font-mono text-[11px] text-neutral-500">
                          #
                        </th>
                        {currentSheetRows[0].map((col, idx) => (
                          <th
                            key={idx}
                            className="border border-neutral-200 px-3 py-2 font-semibold whitespace-nowrap"
                          >
                            {col || `Col ${idx + 1}`}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {currentSheetRows.slice(1).map((row, rIdx) => (
                        <tr key={rIdx} className="hover:bg-neutral-50">
                          <td className="border border-neutral-200 bg-neutral-50/70 px-2.5 py-1.5 font-mono text-[11px] text-neutral-400 tabular-nums">
                            {rIdx + 2}
                          </td>
                          {currentSheetRows[0].map((_col, cIdx) => (
                            <td
                              key={cIdx}
                              className="border border-neutral-200 px-3 py-1.5 text-neutral-800 whitespace-pre-wrap"
                            >
                              {row[cIdx] ?? ''}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          ) : viewerKind === 'zip' ? (
            <div className="grid h-full grid-cols-1 lg:grid-cols-12 bg-white">
              <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-neutral-200 overflow-y-auto p-4">
                <div className="flex items-center justify-between pb-3 border-b border-neutral-200">
                  <div>
                    <h3 className="font-display text-sm font-bold text-neutral-950">
                      ZIP Archive Contents
                    </h3>
                    <p className="text-[11px] text-neutral-500">
                      {zipEntries.filter((e) => !e.dir).length} file(s) inside archive — click any file to preview
                    </p>
                  </div>
                </div>
                <div className="mt-2 divide-y divide-neutral-100">
                  {zipEntries.length === 0 ? (
                    <p className="py-6 text-center text-xs text-neutral-500">Archive is empty.</p>
                  ) : (
                    zipEntries.map((entry) => (
                      <div
                        key={entry.name}
                        className="flex items-center justify-between gap-2 py-2 text-xs"
                      >
                        {entry.dir ? (
                          <div className="flex items-center gap-2 text-neutral-500 min-w-0">
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                            <span className="truncate font-mono">{entry.name}</span>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleInspectZipEntry(entry)}
                            className={`flex flex-1 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors cursor-pointer min-w-0 ${
                              zipPreview?.entryName === entry.name
                                ? 'bg-[#FEF2F2] text-[#E10613] font-semibold'
                                : 'hover:bg-neutral-50 text-neutral-800'
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Eye className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              <span className="truncate font-mono">{entry.name}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[11px] text-neutral-400 tabular-nums">
                              {formatFileSize(entry.sizeBytes)}
                            </span>
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 overflow-auto bg-neutral-50 p-4">
                {zipPreviewBusy ? (
                  <div className="flex h-full items-center justify-center gap-2 text-xs text-neutral-500">
                    <Loader2 className="h-4 w-4 animate-spin text-[#E10613]" />
                    <span>Extracting file preview...</span>
                  </div>
                ) : !zipPreview ? (
                  <div className="flex h-full flex-col items-center justify-center text-center p-6">
                    <Archive className="h-8 w-8 text-neutral-300" />
                    <p className="mt-2 text-xs font-semibold text-neutral-800">
                      Select any file on the left to inspect it inside the app
                    </p>
                    <p className="mt-1 text-[11px] text-neutral-500">
                      Supports images, PDFs, Word DOCX, Excel/CSV, JSON, and text files inside ZIP bundles.
                    </p>
                  </div>
                ) : zipPreview.kind === 'image' && zipPreview.blobUrl ? (
                  <div className="space-y-2">
                    <p className="font-mono text-xs font-semibold text-neutral-700">{zipPreview.entryName}</p>
                    <img
                      src={zipPreview.blobUrl}
                      alt={zipPreview.entryName}
                      className="max-h-[65vh] rounded-xl border border-neutral-200 bg-white object-contain"
                    />
                  </div>
                ) : zipPreview.kind === 'pdf' && zipPreview.pdfBuffer ? (
                  <div className="h-[68vh] overflow-hidden rounded-xl border border-neutral-200 bg-white">
                    <PdfCanvasViewer data={zipPreview.pdfBuffer} fileName={zipPreview.entryName} />
                  </div>
                ) : zipPreview.kind === 'docx' && zipPreview.docxHtml ? (
                  <div className="rounded-xl border border-neutral-200 bg-white p-5">
                    <p className="mb-3 font-mono text-xs font-semibold text-[#E10613]">{zipPreview.entryName}</p>
                    <div
                      className="prose prose-sm max-w-none"
                      dangerouslySetInnerHTML={{ __html: zipPreview.docxHtml }}
                    />
                  </div>
                ) : zipPreview.kind === 'spreadsheet' && zipPreview.spreadsheet ? (
                  <div className="rounded-xl border border-neutral-200 bg-white p-3 overflow-auto">
                    <p className="mb-2 font-mono text-xs font-semibold text-[#E10613]">{zipPreview.entryName}</p>
                    <table className="w-full border-collapse text-xs">
                      <tbody>
                        {(zipPreview.spreadsheet.rowsBySheet[zipPreview.spreadsheet.sheetNames[0]] || [])
                          .slice(0, 120)
                          .map((r, ri) => (
                            <tr key={ri}>
                              {r.map((cell, ci) => (
                                <td key={ci} className="border border-neutral-200 px-2 py-1">
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded-xl border border-neutral-200 bg-white p-4">
                    <p className="mb-2 font-mono text-xs font-semibold text-[#E10613]">{zipPreview.entryName}</p>
                    <pre className="overflow-auto whitespace-pre-wrap font-mono text-xs text-neutral-800">
                      {zipPreview.textContent}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          ) : viewerKind === 'text' && textContent !== null ? (
            <div className="mx-auto my-5 max-w-5xl rounded-2xl border border-neutral-200 bg-white p-5 shadow-xs">
              <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs leading-relaxed text-neutral-900">
                {textContent}
              </pre>
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-neutral-200 bg-white text-[#E10613]">
                <Paperclip className="h-6 w-6" />
              </div>
              <div>
                <p className="font-display text-base font-bold text-neutral-950">{attachment.fileName}</p>
                <p className="mt-1 text-xs text-neutral-500">
                  {attachment.mimeType || 'Binary file'} · {formatFileSize(attachment.sizeBytes)}
                </p>
                <p className="mt-1 text-xs text-neutral-500">
                  Uploaded by {attachment.uploadedByName} on {new Date(attachment.uploadedAt).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownload}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-[#E10613] px-4 py-2 text-xs font-semibold text-white hover:bg-[#B5000E] cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download File</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
