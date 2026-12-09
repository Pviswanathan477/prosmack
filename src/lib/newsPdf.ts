import { DESK_LABELS, type NewsArticle, type NewsDesk, type NewsLang } from '../../shared/types';

/**
 * Builds a printable news digest PDF in the browser.
 *
 * Each block (cover, desk heading, article) is laid out as real HTML off-screen and rasterised with
 * html2canvas, so Tamil text is shaped correctly by the browser (jsPDF's own text engine can't shape
 * Tamil). Blocks are packed onto A4 pages without being split mid-story, and "Read source" areas
 * become clickable links in the PDF. Article text is set with textContent only, never innerHTML.
 */

export interface NewsPdfOptions {
  lang: NewsLang;
  desks: NewsDesk[];
  articles: NewsArticle[];
  /** Label for the period, e.g. "Today · 09 Dec 2026". */
  periodLabel: string;
  includeAnalysis: boolean;
  onProgress?: (done: number, total: number) => void;
}

const TZ = 'Asia/Kolkata';
const PX_WIDTH = 720; // CSS px width of a block
const PAGE = { w: 210, h: 297, mx: 14, top: 14, bottom: 16 }; // mm
const CONTENT_W = PAGE.w - PAGE.mx * 2;
const MM_PER_PX = CONTENT_W / PX_WIDTH;
const GAP_MM = 3;

const count = (n: number, lang: NewsLang) => `${n} ${n === 1 ? L[lang].story : L[lang].stories}`;

const L = {
  en: { title: 'Daily News Digest', stories: 'stories', story: 'story', why: 'Why it matters', opp: 'Business opportunity', impl: 'Implications', breaking: 'BREAKING', source: 'Read source →', page: 'Page' },
  ta: { title: 'தினசரி செய்தி தொகுப்பு', stories: 'செய்திகள்', story: 'செய்தி', why: 'ஏன் முக்கியம்', opp: 'வணிக வாய்ப்பு', impl: 'தாக்கம்', breaking: 'பிரேக்கிங்', source: 'மூலம் →', page: 'Page' },
};

/** YYYY-MM-DD of an instant in the newsroom time zone. */
export function newsDay(iso: string | Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, style: Partial<CSSStyleDeclaration> = {}, text?: string, parent?: HTMLElement) {
  const e = document.createElement(tag);
  Object.assign(e.style, style);
  if (text != null) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

const FONT = '"Inter", "Noto Sans Tamil", system-ui, sans-serif';
const SERIF = '"Playfair Display", "Noto Sans Tamil", Georgia, serif';
const INK = '#0D0E12';
const MUTED = '#5b5d66';
const CRIMSON = '#E10613';

function timeLabel(iso: string, lang: NewsLang) {
  return new Intl.DateTimeFormat(lang === 'ta' ? 'ta-IN' : 'en-IN', { timeZone: TZ, day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

function coverBlock(o: NewsPdfOptions, byDesk: Map<NewsDesk, NewsArticle[]>, total: number) {
  const t = L[o.lang];
  const b = el('div', { background: '#fff', padding: '4px 0 14px', borderBottom: `3px solid ${INK}` });
  const top = el('div', { display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, undefined, b);
  const logo = el('img', { height: '34px' }, undefined, top) as HTMLImageElement;
  logo.src = '/brand/logo.png';
  el('div', { fontSize: '12px', color: MUTED, fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase' }, 'Intelligence Newsroom', top);
  el('div', { fontFamily: SERIF, fontSize: '34px', fontWeight: '900', marginTop: '14px', lineHeight: o.lang === 'ta' ? '1.5' : '1.2' }, t.title, b);
  el('div', { fontSize: '14px', color: MUTED, marginTop: '6px' }, `${o.periodLabel} · ${count(total, o.lang)}`, b);
  const chips = el('div', { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '12px' }, undefined, b);
  for (const d of o.desks.filter((x) => byDesk.get(x)?.length)) {
    el('div', { display: 'inline-block', fontSize: '12px', lineHeight: '18px', fontWeight: '600', padding: '3px 10px 4px', borderRadius: '999px', background: '#F5F5F7', border: '1px solid #e4e4e8' },
      `${DESK_LABELS[d][o.lang]} · ${byDesk.get(d)?.length ?? 0}`, chips);
  }
  return { node: b, links: [] as string[] };
}

function deskBlock(d: NewsDesk, n: number, lang: NewsLang) {
  const b = el('div', { background: '#fff', padding: '10px 0 6px', display: 'flex', alignItems: 'baseline', gap: '10px', borderBottom: `2px solid ${CRIMSON}` });
  el('span', { fontFamily: SERIF, fontSize: '22px', fontWeight: '700' }, DESK_LABELS[d][lang], b);
  el('span', { fontSize: '12px', color: MUTED }, count(n, lang), b);
  return { node: b, links: [] as string[] };
}

function articleBlock(a: NewsArticle, o: NewsPdfOptions, idx: number) {
  const t = L[o.lang];
  const b = el('div', { background: '#fff', padding: '10px 0 12px', borderBottom: '1px solid #e6e6ea' });
  const meta = el('div', { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: MUTED, fontWeight: '600' }, undefined, b);
  el('span', {}, `${idx}.`, meta);
  if (a.breaking) el('span', { background: CRIMSON, color: '#fff', padding: '1px 6px 2px', lineHeight: '14px', display: 'inline-block', borderRadius: '4px', fontSize: '10px', letterSpacing: '0.06em' }, t.breaking, meta);
  el('span', {}, [a.source, timeLabel(a.publishedAt, o.lang)].filter(Boolean).join(' · '), meta);
  el('div', { fontSize: '16px', fontWeight: '700', lineHeight: '1.35', marginTop: '4px' }, a.title, b);
  if (a.summary?.length) {
    const ul = el('ul', { margin: '6px 0 0', paddingLeft: '18px', fontSize: '13px', lineHeight: '1.5', color: '#26272F' }, undefined, b);
    for (const s of a.summary.slice(0, 4)) el('li', { margin: '1px 0' }, s, ul);
  }
  if (o.includeAnalysis) {
    for (const [label, text] of [[t.why, a.whyItMatters], [t.opp, a.businessOpportunity], [t.impl, a.implications]] as const) {
      if (!text?.trim()) continue;
      const p = el('div', { fontSize: '12.5px', lineHeight: '1.5', marginTop: '5px', color: '#26272F' }, undefined, b);
      el('b', { color: INK }, `${label}: `, p);
      p.appendChild(document.createTextNode(text));
    }
  }
  const links: string[] = [];
  if (/^https?:\/\//i.test(a.link)) {
    const link = el('div', { fontSize: '12px', color: CRIMSON, fontWeight: '600', marginTop: '6px', display: 'inline-block' }, t.source, b);
    link.dataset.pdfLink = String(links.length);
    links.push(a.link);
  }
  return { node: b, links };
}

export async function buildNewsPdf(o: NewsPdfOptions): Promise<Blob> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);

  const byDesk = new Map<NewsDesk, NewsArticle[]>();
  for (const d of o.desks) byDesk.set(d, o.articles.filter((a) => a.desk === d));
  const total = [...byDesk.values()].reduce((n, xs) => n + xs.length, 0);

  // Off-screen stage the blocks are laid out in.
  const stage = el('div', { position: 'fixed', left: '-10000px', top: '0', width: `${PX_WIDTH}px`, background: '#fff', color: INK, fontFamily: FONT });
  stage.setAttribute('aria-hidden', 'true');
  stage.setAttribute('translate', 'no');
  document.body.appendChild(stage);

  try {
    const blocks: { node: HTMLElement; links: string[]; keepWithNext?: boolean }[] = [coverBlock(o, byDesk, total)];
    for (const d of o.desks) {
      const list = byDesk.get(d)!;
      if (!list.length) continue;
      blocks.push({ ...deskBlock(d, list.length, o.lang), keepWithNext: true });
      list.forEach((a, i) => blocks.push(articleBlock(a, o, i + 1)));
    }
    for (const bl of blocks) stage.appendChild(bl.node);

    await document.fonts?.ready;
    await Promise.all([...stage.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: `${L[o.lang].title} — ${o.periodLabel}`, creator: 'Prosmack' });
    let y = PAGE.top;
    const maxY = PAGE.h - PAGE.bottom;

    for (let i = 0; i < blocks.length; i++) {
      o.onProgress?.(i, blocks.length);
      const { node, links, keepWithNext } = blocks[i];
      const canvas = await html2canvas(node, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true, windowWidth: PX_WIDTH });
      const hMm = (canvas.height / 2) * MM_PER_PX;
      // Keep a desk heading together with its first story.
      const nextH = keepWithNext && blocks[i + 1] ? Math.min(blocks[i + 1].node.offsetHeight * MM_PER_PX, maxY - PAGE.top) : 0;
      if (y > PAGE.top && y + hMm + nextH > maxY) { pdf.addPage(); y = PAGE.top; }

      if (hMm <= maxY - y) {
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.88), 'JPEG', PAGE.mx, y, CONTENT_W, hMm, undefined, 'FAST');
        // Clickable source links.
        const base = node.getBoundingClientRect();
        node.querySelectorAll<HTMLElement>('[data-pdf-link]').forEach((ln) => {
          const r = ln.getBoundingClientRect();
          pdf.link(PAGE.mx + (r.left - base.left) * MM_PER_PX, y + (r.top - base.top) * MM_PER_PX, r.width * MM_PER_PX, r.height * MM_PER_PX, { url: links[Number(ln.dataset.pdfLink)] });
        });
        y += hMm + GAP_MM;
      } else {
        // A very long story: slice it across pages.
        const pxPerMm = canvas.width / CONTENT_W;
        let srcY = 0;
        while (srcY < canvas.height) {
          const room = maxY - y;
          const slicePx = Math.min(canvas.height - srcY, Math.floor(room * pxPerMm));
          const part = document.createElement('canvas');
          part.width = canvas.width; part.height = slicePx;
          part.getContext('2d')!.drawImage(canvas, 0, srcY, canvas.width, slicePx, 0, 0, canvas.width, slicePx);
          pdf.addImage(part.toDataURL('image/jpeg', 0.88), 'JPEG', PAGE.mx, y, CONTENT_W, slicePx / pxPerMm, undefined, 'FAST');
          srcY += slicePx;
          y += slicePx / pxPerMm + GAP_MM;
          if (srcY < canvas.height) { pdf.addPage(); y = PAGE.top; }
        }
      }
    }

    // Footer on every page.
    const pages = pdf.getNumberOfPages();
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(120);
    for (let p = 1; p <= pages; p++) {
      pdf.setPage(p);
      pdf.text('Prosmack · Intelligence Newsroom', PAGE.mx, PAGE.h - 8);
      pdf.text(`Page ${p} / ${pages}`, PAGE.w - PAGE.mx, PAGE.h - 8, { align: 'right' });
    }
    o.onProgress?.(blocks.length, blocks.length);
    return pdf.output('blob');
  } finally {
    stage.remove();
  }
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
