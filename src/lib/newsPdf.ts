import { DESK_LABELS, type NewsArticle, type NewsDesk, type NewsLang } from '../../shared/types';

/**
 * Builds printable PDFs (news digests, TN Govt announcements, 7 AM / 7 PM briefings) in the browser.
 *
 * Each block (cover, section heading, article, briefing section) is laid out as real HTML off-screen and
 * rasterised with html2canvas, so Tamil text is shaped correctly by the browser (jsPDF's own text engine
 * can't shape Tamil). Blocks are packed onto A4 pages without being split mid-story, and "Read source"
 * areas become clickable links. All text is set with textContent only, never innerHTML.
 *
 * A PDF is a list of parts (e.g. the English edition, then the Tamil edition); each part starts on a new page.
 */

export type PdfPart =
  | { kind: 'articles'; lang: NewsLang; title: string; subtitle: string; sections: { desk: NewsDesk; articles: NewsArticle[] }[]; includeAnalysis: boolean }
  | { kind: 'brief'; lang: NewsLang; title: string; subtitle: string; markdown: string };

const TZ = 'Asia/Kolkata';
const PX_WIDTH = 720; // CSS px width of a block
const PAGE = { w: 210, h: 297, mx: 14, top: 14, bottom: 16 }; // mm
const CONTENT_W = PAGE.w - PAGE.mx * 2;
const MM_PER_PX = CONTENT_W / PX_WIDTH;
const GAP_MM = 3;

const L = {
  en: { stories: 'stories', story: 'story', why: 'Why it matters', opp: 'Business opportunity', impl: 'Implications', breaking: 'BREAKING', source: 'Read source →' },
  ta: { stories: 'செய்திகள்', story: 'செய்தி', why: 'ஏன் முக்கியம்', opp: 'வணிக வாய்ப்பு', impl: 'தாக்கம்', breaking: 'பிரேக்கிங்', source: 'மூலம் →' },
};
const count = (n: number, lang: NewsLang) => `${n} ${n === 1 ? L[lang].story : L[lang].stories}`;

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

type Block = { node: HTMLElement; links: string[]; keepWithNext?: boolean; newPage?: boolean };

function coverBlock(p: PdfPart, chips: string[]): Block {
  const b = el('div', { background: '#fff', padding: '4px 0 14px', borderBottom: `3px solid ${INK}` });
  const top = el('div', { display: 'flex', alignItems: 'center', justifyContent: 'space-between' }, undefined, b);
  const logo = el('img', { height: '34px' }, undefined, top) as HTMLImageElement;
  logo.src = '/brand/logo.png';
  el('div', { fontSize: '12px', color: MUTED, fontWeight: '600', letterSpacing: '0.12em', textTransform: 'uppercase' }, 'Intelligence Newsroom', top);
  el('div', { fontFamily: SERIF, fontSize: '32px', fontWeight: '900', marginTop: '14px', lineHeight: p.lang === 'ta' ? '1.5' : '1.2' }, p.title, b);
  el('div', { fontSize: '14px', color: MUTED, marginTop: '6px' }, p.subtitle, b);
  if (chips.length) {
    const row = el('div', { display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '12px' }, undefined, b);
    for (const c of chips) el('div', { display: 'inline-block', fontSize: '12px', lineHeight: '18px', fontWeight: '600', padding: '3px 10px 4px', borderRadius: '999px', background: '#F5F5F7', border: '1px solid #e4e4e8' }, c, row);
  }
  return { node: b, links: [] };
}

function deskBlock(d: NewsDesk, n: number, lang: NewsLang): Block {
  const b = el('div', { background: '#fff', padding: '10px 0 6px', display: 'flex', alignItems: 'baseline', gap: '10px', borderBottom: `2px solid ${CRIMSON}` });
  el('span', { fontFamily: SERIF, fontSize: '22px', fontWeight: '700' }, DESK_LABELS[d][lang], b);
  el('span', { fontSize: '12px', color: MUTED }, count(n, lang), b);
  return { node: b, links: [], keepWithNext: true };
}

function articleBlock(a: NewsArticle, lang: NewsLang, includeAnalysis: boolean, idx: number): Block {
  const t = L[lang];
  const b = el('div', { background: '#fff', padding: '10px 0 12px', borderBottom: '1px solid #e6e6ea' });
  const meta = el('div', { fontSize: '11px', lineHeight: '20px', color: MUTED, fontWeight: '600' }, undefined, b);
  el('span', { marginRight: '8px' }, `${idx}.`, meta);
  // Plain coloured text: html2canvas misplaces backgrounds on inline badges.
  if (a.breaking) el('span', { color: CRIMSON, fontWeight: '800', letterSpacing: '0.06em', marginRight: '8px' }, `● ${t.breaking}`, meta);
  el('span', {}, [a.source, timeLabel(a.publishedAt, lang)].filter(Boolean).join(' · '), meta);
  el('div', { fontSize: '16px', fontWeight: '700', lineHeight: '1.4', marginTop: '4px' }, a.title, b);
  if (a.summary?.length) {
    const ul = el('ul', { margin: '6px 0 0', paddingLeft: '18px', fontSize: '13px', lineHeight: '1.5', color: '#26272F' }, undefined, b);
    for (const s of a.summary.slice(0, 4)) el('li', { margin: '1px 0' }, s, ul);
  }
  if (includeAnalysis && a.enriched) {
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

/** Append text with **bold** spans (other Markdown markers are dropped). */
function inline(parent: HTMLElement, text: string) {
  const plain = (t: string) => t.replace(/`([^`]*)`/g, '$1').replace(/(^|[\s(])[_*]([^_*]+)[_*](?=[\s).,;:!?]|$)/g, '$1$2');
  text.split(/(\*\*[^*]+\*\*|__[^_]+__)/g).forEach((part) => {
    if (!part) return;
    if (/^(\*\*|__).+(\*\*|__)$/.test(part)) el('b', { color: INK }, plain(part.slice(2, -2)), parent);
    else parent.appendChild(document.createTextNode(plain(part)));
  });
}

/** Briefing Markdown → blocks: each "##" section (with its bullets) stays together on a page. */
function briefBlocks(md: string): Block[] {
  const blocks: Block[] = [];
  let cur: HTMLElement | null = null;
  let list: HTMLElement | null = null;
  const start = () => { cur = el('div', { background: '#fff', padding: '8px 0 10px' }); blocks.push({ node: cur, links: [] }); list = null; };
  for (const raw of md.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) { list = null; continue; }
    if (/^#\s/.test(line)) continue; // the cover already carries the title
    const h = line.match(/^#{2,4}\s+(.*)$/);
    if (h) {
      start();
      el('div', { fontFamily: SERIF, fontSize: '19px', fontWeight: '700', paddingBottom: '4px', marginBottom: '6px', borderBottom: `2px solid ${CRIMSON}` }, h[1].replace(/[*_]/g, ''), cur!);
      continue;
    }
    if (!cur) start();
    const bullet = line.match(/^([-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!list) list = el('ul', { margin: '2px 0 4px', paddingLeft: '18px', fontSize: '13.5px', lineHeight: '1.55', color: '#26272F' }, undefined, cur!);
      inline(el('li', { margin: '2px 0' }, undefined, list), bullet[2]);
    } else {
      list = null;
      inline(el('p', { margin: '4px 0', fontSize: '13.5px', lineHeight: '1.6', color: '#26272F' }, undefined, cur!), line);
    }
  }
  return blocks;
}

function partBlocks(p: PdfPart): Block[] {
  if (p.kind === 'brief') {
    return [{ ...coverBlock(p, []), newPage: true }, ...briefBlocks(p.markdown)];
  }
  const total = p.sections.reduce((n, s) => n + s.articles.length, 0);
  const chips = p.sections.filter((s) => s.articles.length).map((s) => `${DESK_LABELS[s.desk][p.lang]} · ${s.articles.length}`);
  const sub = `${p.subtitle} · ${count(total, p.lang)}`;
  const out: Block[] = [{ ...coverBlock({ ...p, subtitle: sub }, chips), newPage: true }];
  for (const s of p.sections) {
    if (!s.articles.length) continue;
    if (p.sections.length > 1) out.push(deskBlock(s.desk, s.articles.length, p.lang));
    s.articles.forEach((a, i) => out.push(articleBlock(a, p.lang, p.includeAnalysis, i + 1)));
  }
  return out;
}

export async function buildPdf(parts: PdfPart[], onProgress?: (done: number, total: number) => void): Promise<Blob> {
  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([import('jspdf'), import('html2canvas')]);

  const stage = el('div', { position: 'fixed', left: '-10000px', top: '0', width: `${PX_WIDTH}px`, background: '#fff', color: INK, fontFamily: FONT });
  stage.setAttribute('aria-hidden', 'true');
  stage.setAttribute('translate', 'no');
  document.body.appendChild(stage);

  try {
    const blocks = parts.flatMap(partBlocks);
    for (const bl of blocks) stage.appendChild(bl.node);
    await document.fonts?.ready;
    await Promise.all([...stage.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
    pdf.setProperties({ title: parts.map((p) => p.title).join(' / '), creator: 'Prosmack' });
    let y = PAGE.top;
    let first = true;
    const maxY = PAGE.h - PAGE.bottom;

    for (let i = 0; i < blocks.length; i++) {
      onProgress?.(i, blocks.length);
      const { node, links, keepWithNext, newPage } = blocks[i];
      if (newPage && !first) { pdf.addPage(); y = PAGE.top; }
      first = false;
      const canvas = await html2canvas(node, { scale: 2, backgroundColor: '#ffffff', logging: false, useCORS: true, windowWidth: PX_WIDTH });
      const hMm = (canvas.height / 2) * MM_PER_PX;
      const nextH = keepWithNext && blocks[i + 1] ? Math.min(blocks[i + 1].node.offsetHeight * MM_PER_PX, maxY - PAGE.top) : 0;
      if (y > PAGE.top && y + hMm + nextH > maxY) { pdf.addPage(); y = PAGE.top; }

      if (hMm <= maxY - y) {
        pdf.addImage(canvas.toDataURL('image/jpeg', 0.88), 'JPEG', PAGE.mx, y, CONTENT_W, hMm, undefined, 'FAST');
        const base = node.getBoundingClientRect();
        node.querySelectorAll<HTMLElement>('[data-pdf-link]').forEach((ln) => {
          const r = ln.getBoundingClientRect();
          pdf.link(PAGE.mx + (r.left - base.left) * MM_PER_PX, y + (r.top - base.top) * MM_PER_PX, r.width * MM_PER_PX, r.height * MM_PER_PX, { url: links[Number(ln.dataset.pdfLink)] });
        });
        y += hMm + GAP_MM;
      } else {
        // A very long block: slice it across pages.
        const pxPerMm = canvas.width / CONTENT_W;
        let srcY = 0;
        while (srcY < canvas.height) {
          const slicePx = Math.min(canvas.height - srcY, Math.floor((maxY - y) * pxPerMm));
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

    const pages = pdf.getNumberOfPages();
    pdf.setFont('helvetica', 'normal'); pdf.setFontSize(8); pdf.setTextColor(120);
    for (let p = 1; p <= pages; p++) {
      pdf.setPage(p);
      pdf.text('Prosmack · Intelligence Newsroom', PAGE.mx, PAGE.h - 8);
      pdf.text(`Page ${p} / ${pages}`, PAGE.w - PAGE.mx, PAGE.h - 8, { align: 'right' });
    }
    onProgress?.(blocks.length, blocks.length);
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
