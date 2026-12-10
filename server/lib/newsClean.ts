import type { NewsLang } from '../../shared/types.js';

/**
 * Headline hygiene for feeds that carry YouTube-style titles, e.g.
 *   "Vandalur Zoo Tiger Escape BIG BREAKING | "புலி விரைவில் பிடிக்கப்படும்" - அமைச்சர் உறுதி | Chennai #News18Tamil"
 * becomes
 *   "Vandalur Zoo Tiger Escape: "புலி விரைவில் பிடிக்கப்படும்" - அமைச்சர் உறுதி"
 */

const TAMIL = /[஀-௿]/;
const HASHTAG = /(^|\s)[#＃][\p{L}\p{M}\p{N}_]+/gu;
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}\u{FE0F}\u{200D}]/gu;
// Clickbait / search-hint phrases that are never part of the actual news.
const NOISE_PHRASES = /\b(big\s+breaking|breaking\s+news|just\s+in|live\s+updates?|live\s+news|latest\s+news|today\s+news|tamil\s+news|news\s+tamil|top\s+news|trending|viral\s+video|full\s+video|exclusive|watch\s+video|shorts?)\b|\bbreaking\b|பிரேக்கிங்|லேட்டஸ்ட்/giu;
// Segments that are only a place, channel or tag ("Chennai", "News18 Tamil", "Sun News").
const CHANNEL_WORDS = /\b(news\s*18|news18|thanthi|polimer|sun\s*news|puthiya\s*thalaimurai|kalaignar|jaya\s*plus|news\s*7|news7|tamil\s*janam|sathiyam|captain|raj|ibc|oneindia|vikatan|dinamalar|dinakaran|dinamani|maalaimalar|samayam|zee|tv|channel|tamil)\b/i;
/** Items that are streams, promos or videos rather than news. */
const NOT_NEWS = /(^|\s|\|)\s*(🔴\s*)?live\s*(tv|stream|streaming|telecast|:|\||$)|\b24\s*[x×]\s*7\b|\bfull\s+episode\b|\bepisode\s*\d+|\bpromo\b|\btrailer\b|\bteaser\b|\bshorts\b|#shorts|\bpodcast\b|நேரலை|லைவ்\s*(டிவி|:)|இன்றைய\s*(முக்கிய|தலைப்பு)|தலைப்புச்\s*செய்திகள்|செய்திச்\s*சுருக்கம்|\b(top\s+\d+\s+news|news\s+headlines|headlines\s+today|morning\s+news|evening\s+news|news\s+bulletin|news\s+wrap)\b/iu;

const words = (s: string) => s.split(/\s+/).filter(Boolean);
const squash = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([,.:;!?])/g, '$1').trim();
const trimPunct = (s: string) => s.replace(/^[\s\-–—:|,.·•]+|[\s\-–—:|,·•]+$/g, '').trim();

export function isNotNews(title: string): boolean {
  return NOT_NEWS.test(title);
}

export function cleanTitle(raw: string, lang: NewsLang, source = ''): string {
  let t = raw.replace(HASHTAG, ' ').replace(EMOJI, ' ');
  if (source) {
    // Trailing outlet name, with or without a separator ("… | Chennai News18 Tamil", "… - Vikatan").
    const esc = source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(`[\\s|\\-–—:]*${esc}\\s*$`, 'iu'), '');
  }
  const segments = t.split(/\s*[|｜]\s*/).map((s) => trimPunct(squash(s.replace(NOISE_PHRASES, ' ')))).filter(Boolean);
  if (segments.length > 1) {
    const meaningful = segments.filter((s) => {
      const n = words(s).length;
      if (TAMIL.test(s)) return n >= 2;
      if (n <= 2) return false; // "Chennai", "Tamil Nadu", "News18 Tamil"
      if (n <= 4 && CHANNEL_WORDS.test(s)) return false;
      return true;
    });
    const hasTamil = meaningful.some((s) => TAMIL.test(s));
    // Tamil edition: Tamil segments, plus a leading English topic line if the title starts with one.
    let keep = lang === 'ta' && hasTamil
      ? meaningful.filter((s, i) => TAMIL.test(s) || (i === 0 && segments.indexOf(s) === 0))
      : meaningful;
    if (!keep.length) keep = [segments.reduce((a, b) => (words(b).length > words(a).length ? b : a))];
    t = keep.slice(0, 2).join(': ');
  } else t = segments[0] ?? t;
  t = trimPunct(squash(t));
  return t || squash(raw);
}

function tokens(s: string): Set<string> {
  return new Set(s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2));
}
function overlap(a: string, b: string): number {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let i = 0;
  for (const x of A) if (B.has(x)) i++;
  return i / Math.min(A.size, B.size);
}

const DESK_DATE_LINE = /^.{2,60}\s·\s\d{4}-\d{2}-\d{2}$/;
const REPORTED_BY = /^Reported by .*\.$/;

/** Drop summary bullets that just repeat the headline, the "Desk · date" stamp, or "Reported by …". */
export function cleanSummary(summary: unknown, title: string, rawTitle = title): string[] {
  if (!Array.isArray(summary)) return [];
  const out: string[] = [];
  for (const s of summary) {
    if (typeof s !== 'string') continue;
    const line = squash(s.replace(HASHTAG, ' ').replace(EMOJI, ' '));
    if (!line || DESK_DATE_LINE.test(line) || REPORTED_BY.test(line)) continue;
    if (line === title || line === rawTitle || overlap(line, title) >= 0.7 || overlap(line, rawTitle) >= 0.7) continue;
    if (out.some((o) => overlap(o, line) >= 0.8)) continue;
    out.push(line);
  }
  return out;
}
