import React, { useEffect, useRef, useState } from 'react';
import { Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

interface PdfCanvasViewerProps {
  data: ArrayBuffer;
  fileName: string;
}

export const PdfCanvasViewer: React.FC<PdfCanvasViewerProps> = ({ data, fileName }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const renderPdf = async () => {
      setLoading(true);
      setError(null);
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

        // Clone ArrayBuffer because pdf.js transfers it to the worker
        const cloned = data.slice(0);
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(cloned) });
        const pdf = await loadingTask.promise;
        if (cancelled) return;

        setPageCount(pdf.numPages);
        const container = containerRef.current;
        if (!container) return;
        container.innerHTML = '';

        const maxPages = Math.min(pdf.numPages, 60);
        for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNum);
          const viewport = page.getViewport({ scale });

          const wrapper = document.createElement('div');
          wrapper.className = 'mb-4 flex flex-col items-center';

          const canvas = document.createElement('canvas');
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = 'max-w-full h-auto rounded-lg border border-neutral-200 bg-white shadow-sm';

          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.scale(dpr, dpr);
            await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          }

          const caption = document.createElement('span');
          caption.className = 'mt-1.5 font-mono text-[11px] text-neutral-400';
          caption.textContent = `Page ${pageNum} of ${pdf.numPages}`;

          wrapper.appendChild(canvas);
          wrapper.appendChild(caption);
          container.appendChild(wrapper);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to render PDF pages.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    renderPdf();
    return () => {
      cancelled = true;
    };
  }, [data, scale]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 bg-white px-4 py-2 text-xs">
        <span className="font-mono text-neutral-600 tabular-nums">
          {loading ? 'Rendering PDF...' : `${pageCount} page${pageCount === 1 ? '' : 's'} · ${fileName}`}
        </span>
        <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-1.5 py-0.5">
          <button
            type="button"
            aria-label="Zoom out PDF"
            onClick={() => setScale((s) => Math.max(0.75, Number((s - 0.25).toFixed(2))))}
            className="rounded p-1 text-neutral-700 hover:bg-white cursor-pointer"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] font-semibold text-neutral-800 tabular-nums">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in PDF"
            onClick={() => setScale((s) => Math.min(2.5, Number((s + 0.25).toFixed(2))))}
            className="rounded p-1 text-neutral-700 hover:bg-white cursor-pointer"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 overflow-auto p-4 sm:p-6">
        {loading && (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-neutral-600">
            <Loader2 className="h-5 w-5 animate-spin text-[#E10613]" />
            <span>Rendering PDF pages inside app...</span>
          </div>
        )}
        {error && (
          <div className="py-12 text-center text-xs font-semibold text-[#E10613]">{error}</div>
        )}
        <div
          ref={containerRef}
          data-testid="pdf-canvas-pages"
          className={loading ? 'hidden' : 'mx-auto flex flex-col items-center'}
        />
      </div>
    </div>
  );
};
