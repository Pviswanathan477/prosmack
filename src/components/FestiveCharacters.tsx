import type { FestivalStyle } from '../../shared/festivals';
import { cx } from '../lib/format';

/**
 * Small festival characters (48×48 SVG) used beside page titles, on card corners and in empty states.
 * Each festival look has a few, picked by index so neighbouring cards differ.
 */
type C = () => JSX.Element;

const Santa: C = () => (
  <svg viewBox="0 0 48 48">
    <path d="M10 20 Q14 4 32 6 Q42 8 42 18 L36 16 Q30 10 22 14 Z" fill="#E10613" />
    <circle cx="42" cy="19" r="4" fill="#fff" />
    <circle cx="24" cy="26" r="11" fill="#FDD5B1" />
    <rect x="9" y="17" width="30" height="6" rx="3" fill="#fff" />
    <path d="M12 29 Q14 46 24 46 Q34 46 36 29 Q30 34 24 33 Q18 34 12 29 Z" fill="#fff" />
    <circle cx="20" cy="26" r="1.6" fill="#1F2937" className="psk-wink" /><circle cx="28" cy="26" r="1.6" fill="#1F2937" />
    <circle cx="24" cy="30" r="2.2" fill="#F87171" />
    <path d="M19 33 Q24 36 29 33" stroke="#9CA3AF" strokeWidth="1.5" fill="none" />
    <circle cx="17" cy="30" r="2" fill="#FCA5A5" opacity=".7" /><circle cx="31" cy="30" r="2" fill="#FCA5A5" opacity=".7" />
  </svg>
);
const Snowman: C = () => (
  <svg viewBox="0 0 48 48">
    <circle cx="24" cy="35" r="11" fill="#fff" stroke="#CBD5E1" />
    <circle cx="24" cy="18" r="8" fill="#fff" stroke="#CBD5E1" />
    <rect x="16" y="4" width="16" height="3" fill="#1F2937" /><rect x="19" y="-3" width="10" height="8" fill="#1F2937" />
    <circle cx="21" cy="17" r="1.2" fill="#1F2937" /><circle cx="27" cy="17" r="1.2" fill="#1F2937" />
    <path d="M24 19 l6 2 l-6 1 z" fill="#F97316" />
    <path d="M15 25 h18 l-2 4 h-4 v6 h-4 v-6 h-6 z" fill="#E10613" />
    <circle cx="24" cy="33" r="1.2" fill="#1F2937" /><circle cx="24" cy="38" r="1.2" fill="#1F2937" />
    <path d="M13 32 l-8 -6 M35 32 l8 -6" stroke="#92400E" strokeWidth="1.5" className="psk-wave-arm" />
  </svg>
);
const Reindeer: C = () => (
  <svg viewBox="0 0 48 48">
    <path d="M14 14 l-6 -10 M11 9 l-6 0 M34 14 l6 -10 M37 9 l6 0" stroke="#92400E" strokeWidth="2.5" strokeLinecap="round" />
    <ellipse cx="12" cy="20" rx="5" ry="3" fill="#B45309" /><ellipse cx="36" cy="20" rx="5" ry="3" fill="#B45309" />
    <ellipse cx="24" cy="27" rx="12" ry="14" fill="#B45309" />
    <ellipse cx="24" cy="35" rx="8" ry="6" fill="#FDE68A" />
    <circle cx="19" cy="23" r="2" fill="#1F2937" /><circle cx="29" cy="23" r="2" fill="#1F2937" />
    <circle cx="24" cy="32" r="4" fill="#E10613" className="psk-pulse" />
  </svg>
);
const GiftBox: C = () => (
  <svg viewBox="0 0 48 48">
    <rect x="8" y="20" width="32" height="24" rx="3" fill="#16A34A" />
    <rect x="6" y="14" width="36" height="8" rx="2" fill="#15803D" />
    <rect x="21" y="14" width="6" height="30" fill="#F5B700" />
    <path d="M24 14 q-12 -10 -10 -2 q2 4 10 2 q12 -10 10 -2 q-2 4 -10 2" fill="#F5B700" />
  </svg>
);
const PartyFace: C = () => (
  <svg viewBox="0 0 48 48">
    <path d="M14 18 L24 0 L32 18 Z" fill="#A855F7" /><circle cx="24" cy="1" r="3" fill="#F5B700" />
    <path d="M16 13 l14 -2 M18 8 l9 -1" stroke="#F5B700" strokeWidth="2" />
    <circle cx="24" cy="30" r="14" fill="#FDE047" />
    <path d="M17 27 q2 -3 4 0 M27 27 q2 -3 4 0" stroke="#1F2937" strokeWidth="2" fill="none" />
    <path d="M16 33 Q24 42 32 33 Z" fill="#7C2D12" />
    <path d="M34 36 l10 -4 l-2 4 l4 2 z" fill="#38BDF8" />
  </svg>
);
const Clock: C = () => (
  <svg viewBox="0 0 48 48">
    <circle cx="24" cy="26" r="18" fill="#fff" stroke="#A855F7" strokeWidth="4" />
    {[0, 1, 2, 3].map((i) => <rect key={i} x="23" y="10" width="2" height="4" fill="#A855F7" transform={`rotate(${i * 90} 24 26)`} />)}
    <rect x="23" y="13" width="2" height="13" fill="#1F2937" />
    <rect x="23" y="16" width="2" height="10" fill="#E10613" style={{ transformOrigin: '24px 26px' }} className="psk-tick" />
    <circle cx="24" cy="26" r="2" fill="#1F2937" />
    <path d="M10 8 l6 6 M38 8 l-6 6" stroke="#F5B700" strokeWidth="3" strokeLinecap="round" />
  </svg>
);
const Cow: C = () => (
  <svg viewBox="0 0 48 48">
    <path d="M12 14 Q4 6 8 2 M36 14 Q44 6 40 2" stroke="#E10613" strokeWidth="4" fill="none" strokeLinecap="round" />
    <path d="M10 8 Q6 4 8 2 M38 8 Q42 4 40 2" stroke="#2563EB" strokeWidth="4" fill="none" strokeLinecap="round" />
    <ellipse cx="8" cy="20" rx="6" ry="3" fill="#E7E5E4" transform="rotate(-20 8 20)" /><ellipse cx="40" cy="20" rx="6" ry="3" fill="#E7E5E4" transform="rotate(20 40 20)" />
    <path d="M12 16 Q24 10 36 16 L34 34 Q24 40 14 34 Z" fill="#F5F5F4" stroke="#D6D3D1" />
    <circle cx="24" cy="15" r="2" fill="#E10613" />
    <circle cx="19" cy="23" r="2" fill="#1F2937" /><circle cx="29" cy="23" r="2" fill="#1F2937" />
    <ellipse cx="24" cy="36" rx="10" ry="7" fill="#FBCFE8" />
    <circle cx="20" cy="36" r="1.5" fill="#9D174D" /><circle cx="28" cy="36" r="1.5" fill="#9D174D" />
    <path d="M14 44 q10 -4 20 0" stroke="#F59E0B" strokeWidth="3" fill="none" />
    <circle cx="24" cy="46" r="2.5" fill="#F5B700" className="psk-swing" style={{ transformOrigin: '24px 42px' }} />
  </svg>
);
const Pot: C = () => (
  <svg viewBox="0 0 48 48">
    <ellipse cx="24" cy="16" rx="13" ry="4" fill="#fff" />
    {[14, 20, 26, 32].map((x, i) => <circle key={x} cx={x} cy="14" r="3.5" fill="#fff" className="psk-bubble" style={{ animationDelay: `${i * 0.3}s` }} />)}
    <path d="M10 18 h28 q8 14 -4 28 h-20 q-12 -14 -4 -28 z" fill="#B45309" />
    <path d="M11 22 h26" stroke="#FDE047" strokeWidth="3" />
    <path d="M14 28 q10 6 20 0" stroke="#16A34A" strokeWidth="2" fill="none" />
    <circle cx="24" cy="36" r="2" fill="#FDE047" />
  </svg>
);
const Sun: C = () => (
  <svg viewBox="0 0 48 48">
    <g className="psk-spin" style={{ transformOrigin: '24px 24px' }}>
      {Array.from({ length: 12 }, (_, i) => <rect key={i} x="23" y="1" width="2" height="8" rx="1" fill="#F97316" transform={`rotate(${i * 30} 24 24)`} />)}
    </g>
    <circle cx="24" cy="24" r="12" fill="#FACC15" />
    <circle cx="20" cy="22" r="1.5" fill="#7C2D12" /><circle cx="28" cy="22" r="1.5" fill="#7C2D12" />
    <path d="M19 27 q5 4 10 0" stroke="#7C2D12" strokeWidth="1.5" fill="none" />
  </svg>
);
const Sugarcane: C = () => (
  <svg viewBox="0 0 48 48">
    {[16, 30].map((x, i) => (
      <g key={x} className="psk-sway" style={{ transformOrigin: `${x}px 48px`, animationDelay: `${i * 0.5}s` }}>
        <rect x={x - 2.5} y="10" width="5" height="38" fill="#7C3AED" />
        {[18, 28, 38].map((y) => <rect key={y} x={x - 3} y={y} width="6" height="2" fill="#4C1D95" />)}
        <path d={`M${x} 11 q-10 -8 -14 -2 M${x} 11 q10 -10 14 -4`} stroke="#16A34A" strokeWidth="3" fill="none" strokeLinecap="round" />
      </g>
    ))}
  </svg>
);
const Diya: C = () => (
  <svg viewBox="0 0 48 48">
    <circle cx="24" cy="22" r="14" fill="#FDBA74" opacity=".3" className="psk-pulse" />
    <path d="M24 6 q-7 10 -4 18 q4 4 8 0 q3 -8 -4 -18 z" fill="#FDE047" className="psk-flame" />
    <path d="M24 14 q-3 5 -2 9 q2 2 4 0 q1 -5 -2 -9 z" fill="#F97316" className="psk-flame" />
    <path d="M6 28 h36 q-4 16 -18 16 q-14 0 -18 -16 z" fill="#B45309" />
    <path d="M8 30 h32" stroke="#FDE047" strokeWidth="2.5" />
    {[16, 24, 32].map((x) => <circle key={x} cx={x} cy="36" r="2" fill="#FDE047" />)}
  </svg>
);
const Lantern: C = () => (
  <svg viewBox="0 0 48 48">
    <line x1="24" y1="0" x2="24" y2="8" stroke="#CA8A04" strokeWidth="1.5" />
    <path d="M14 12 h20 l-4 -5 h-12 z" fill="#CA8A04" />
    <rect x="12" y="12" width="24" height="26" rx="9" fill="#F59E0B" />
    <rect x="18" y="16" width="12" height="18" rx="5" fill="#FEF3C7" className="psk-pulse" />
    <path d="M14 38 h20 l-5 6 h-10 z" fill="#CA8A04" />
    <path d="M24 44 v4" stroke="#E10613" strokeWidth="2" />
  </svg>
);
const Rocket: C = () => (
  <svg viewBox="0 0 48 48">
    <g className="psk-launch">
      <path d="M24 4 q8 8 6 24 h-12 q-2 -16 6 -24 z" fill="#E10613" />
      <circle cx="24" cy="16" r="3.5" fill="#FDE68A" />
      <path d="M18 24 l-6 8 h7 z M30 24 l6 8 h-7 z" fill="#F59E0B" />
      <path d="M20 28 q4 14 4 16 q0 -2 4 -16 z" fill="#FDE047" className="psk-flame" />
    </g>
    {[[8, 10], [40, 8], [38, 30], [8, 34]].map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2" fill="#FDE047" className="psk-blink" style={{ animationDelay: `${i * 0.3}s` }} />)}
  </svg>
);
const Marigold: C = () => (
  <svg viewBox="0 0 48 48">
    <g className="psk-spin-slow" style={{ transformOrigin: '24px 22px' }}>
      {Array.from({ length: 10 }, (_, i) => <ellipse key={i} cx="24" cy="10" rx="5" ry="8" fill={i % 2 ? '#F97316' : '#FACC15'} transform={`rotate(${i * 36} 24 22)`} />)}
    </g>
    <circle cx="24" cy="22" r="6" fill="#EA580C" />
    <path d="M24 34 q-10 6 -14 12 q10 0 14 -6 q4 6 14 6 q-4 -6 -14 -12" fill="#16A34A" />
  </svg>
);
const Crescent: C = () => (
  <svg viewBox="0 0 48 48">
    <g className="psk-glow" style={{ transformOrigin: '22px 24px' }}>
      <circle cx="22" cy="24" r="16" fill="#FDE68A" /><circle cx="30" cy="19" r="14" fill="#fff" />
    </g>
    <polygon points="38,8 40,13 45,13 41,16 43,21 38,18 33,21 35,16 31,13 36,13" fill="#F5B700" className="psk-blink" />
  </svg>
);
const Flag: C = () => (
  <svg viewBox="0 0 48 48">
    <rect x="8" y="4" width="2.5" height="44" fill="#9CA3AF" />
    <g className="psk-flutter" style={{ transformOrigin: '10px 14px' }}>
      <rect x="10" y="6" width="30" height="8" fill="#FF9933" /><rect x="10" y="14" width="30" height="8" fill="#fff" stroke="#E5E7EB" strokeWidth=".5" /><rect x="10" y="22" width="30" height="8" fill="#138808" />
      <circle cx="25" cy="18" r="3" fill="none" stroke="#1E3A8A" strokeWidth="1" />
    </g>
  </svg>
);
const Balloons: C = () => (
  <svg viewBox="0 0 48 48">
    {[[14, '#FF9933', 0], [24, '#fff', 0.4], [34, '#138808', 0.8]].map(([x, c, d]) => (
      <g key={String(x)} className="psk-rise" style={{ animationDelay: `${d}s` }}>
        <ellipse cx={Number(x)} cy="16" rx="7" ry="9" fill={String(c)} stroke="#0002" />
        <path d={`M${x} 25 q-3 10 0 22`} stroke="#9CA3AF" fill="none" />
      </g>
    ))}
  </svg>
);

const CAST: Record<FestivalStyle, C[]> = {
  christmas: [Santa, Snowman, Reindeer, GiftBox],
  newyear: [PartyFace, Clock, Rocket, GiftBox],
  pongal: [Cow, Pot, Sun, Sugarcane],
  deepavali: [Diya, Rocket, Lantern, Diya],
  pooja: [Marigold, Diya],
  eid: [Crescent, Lantern, Crescent, Lantern],
  national: [Flag, Balloons, Flag, Balloons],
};

export function Character({ style, index = 0, className, bob = true }: { style: FestivalStyle; index?: number; className?: string; bob?: boolean }) {
  const list = CAST[style];
  const Ch = list[((index % list.length) + list.length) % list.length];
  return <span aria-hidden className={cx('pointer-events-none inline-block select-none', bob && 'psk-bob', className)}><Ch /></span>;
}

/** Stable small number from a string, to give each page or card its own character. */
export function pickIndex(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
