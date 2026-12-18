import type { FestivalStyle } from '../../shared/festivals';
import { cx } from '../lib/format';

/** Animated illustration for the dashboard banner, one per festival look. Pure SVG + CSS. */
export function FestiveScene({ style, className }: { style: FestivalStyle; className?: string }) {
  const S = SCENES[style];
  return <div aria-hidden className={cx('pointer-events-none select-none', className)}><S /></div>;
}

function Christmas() {
  const balls = [[100, 62, '#E10613'], [86, 84, '#F5B700'], [116, 86, '#38BDF8'], [78, 106, '#fff'], [104, 108, '#E10613'], [126, 110, '#F5B700'], [94, 128, '#38BDF8'], [120, 130, '#fff']] as const;
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      <g className="psk-sway" style={{ transformOrigin: '100px 150px' }}>
        <polygon points="100,22 60,90 140,90" fill="#166534" />
        <polygon points="100,46 52,120 148,120" fill="#15803D" />
        <polygon points="100,72 44,148 156,148" fill="#166534" />
        <path d="M66 98 Q100 112 134 96 M58 128 Q100 142 142 124" stroke="#F5B700" strokeWidth="2" fill="none" strokeDasharray="3 4" className="psk-march" />
        {balls.map(([x, y, c], i) => <circle key={i} cx={x} cy={y} r="5" fill={c} className="psk-blink" style={{ animationDelay: `${i * 0.25}s` }} />)}
        <g className="psk-glow" style={{ transformOrigin: '100px 20px' }}>
          <polygon points="100,6 104,16 115,16 106,23 109,34 100,27 91,34 94,23 85,16 96,16" fill="#FDE047" />
        </g>
      </g>
      <rect x="92" y="148" width="16" height="10" fill="#7C2D12" />
      <g><rect x="140" y="136" width="20" height="18" rx="2" fill="#E10613" /><rect x="148" y="136" width="4" height="18" fill="#FDE047" /></g>
      <g><rect x="34" y="140" width="18" height="14" rx="2" fill="#38BDF8" /><rect x="41" y="140" width="4" height="14" fill="#fff" /></g>
    </svg>
  );
}

/** Santa's sleigh flying across the whole banner every few seconds. */
export function Sleigh() {
  return (
    <div aria-hidden className="psk-fly pointer-events-none absolute left-0 top-6 w-40">
      <svg viewBox="0 0 160 50" className="w-full">
        {[0, 34].map((dx) => (
          <g key={dx} transform={`translate(${dx},8)`} className="psk-gallop" style={{ animationDelay: `${dx / 100}s` }}>
            <ellipse cx="18" cy="18" rx="12" ry="6" fill="#92400E" />
            <circle cx="31" cy="11" r="4.5" fill="#92400E" />
            <path d="M30 6 l-3 -6 M30 6 l3 -6 M33 5 l5 -4" stroke="#FDE68A" strokeWidth="1.5" />
            <path d="M10 22 l-3 9 M16 23 l1 9 M22 23 l-2 9 M27 22 l3 9" stroke="#92400E" strokeWidth="2" />
            {dx === 0 && <circle cx="35" cy="11" r="1.8" fill="#E10613" />}
          </g>
        ))}
        <path d="M70 22 L90 26" stroke="#FDE68A" strokeWidth="1" />
        <path d="M88 16 h40 q10 0 12 -10 l4 0 q-2 22 -20 24 h-34 z" fill="#E10613" />
        <path d="M86 34 h56 q8 0 10 -6" stroke="#FDE047" strokeWidth="2" fill="none" />
        <circle cx="116" cy="9" r="6" fill="#fff" /><rect x="110" y="12" width="12" height="8" fill="#E10613" />
        <rect x="124" y="4" width="10" height="10" fill="#16A34A" /><rect x="128" y="4" width="2" height="10" fill="#FDE047" />
      </svg>
    </div>
  );
}

function Fireworks({ colours = ['#F5B700', '#A855F7', '#38BDF8', '#F43F5E'] }: { colours?: string[] }) {
  const bursts = [[60, 50, 0], [140, 40, 0.8], [100, 90, 1.6], [170, 100, 2.3]] as const;
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      {bursts.map(([x, y, d], b) => (
        <g key={b} transform={`translate(${x},${y})`}>
          <g className="psk-burst" style={{ animationDelay: `${d}s` }}>
            {Array.from({ length: 12 }, (_, i) => {
              const a = (Math.PI * 2 * i) / 12;
              return <line key={i} x1={Math.cos(a) * 6} y1={Math.sin(a) * 6} x2={Math.cos(a) * 24} y2={Math.sin(a) * 24}
                stroke={colours[(b + i) % colours.length]} strokeWidth="2.5" strokeLinecap="round" />;
            })}
            <circle r="3" fill="#fff" />
          </g>
          <line x1="0" y1="160" x2="0" y2="30" stroke={colours[b % colours.length]} strokeWidth="2" className="psk-rocket" style={{ animationDelay: `${d}s` }} />
        </g>
      ))}
    </svg>
  );
}

function NewYear() {
  return (
    <div className="relative h-full w-full">
      <Fireworks />
      <p className="psk-shimmer absolute inset-x-0 bottom-2 text-center font-serif text-4xl font-bold">{new Date().getMonth() === 11 ? new Date().getFullYear() + 1 : new Date().getFullYear()}</p>
    </div>
  );
}

function Pongal() {
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      <circle cx="100" cy="70" r="40" fill="#FDE047" opacity=".35" className="psk-pulse" style={{ transformOrigin: '100px 70px' }} />
      {[28, 172].map((x, i) => (
        <g key={x} className="psk-sway" style={{ transformOrigin: `${x}px 158px`, animationDelay: `${i * 0.7}s` }}>
          <rect x={x - 3} y="30" width="6" height="128" fill="#6D28D9" />
          {[50, 80, 110, 140].map((y) => <rect key={y} x={x - 3.5} y={y} width="7" height="3" fill="#4C1D95" />)}
          <path d={`M${x} 32 q-18 -14 -26 -4 M${x} 32 q18 -16 26 -6 M${x} 40 q-14 -4 -22 6`} stroke="#16A34A" strokeWidth="4" fill="none" strokeLinecap="round" />
        </g>
      ))}
      {[0, 1, 2, 3].map((i) => <path key={i} d={`M${86 + i * 9} 70 q-6 -12 0 -22 q6 -10 0 -20`} stroke="#fff" strokeWidth="2.5" fill="none" opacity=".7" className="psk-steam" style={{ animationDelay: `${i * 0.6}s` }} />)}
      <ellipse cx="100" cy="84" rx="34" ry="8" fill="#fff" />
      {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} cx={72 + i * 11} cy={84} r={5 + (i % 3)} fill="#fff" className="psk-bubble" style={{ animationDelay: `${i * 0.35}s` }} />)}
      <path d="M68 86 q-8 2 -6 14 M132 86 q8 2 6 14" stroke="#fff" strokeWidth="5" strokeLinecap="round" className="psk-drip" />
      <path d="M64 88 h72 q14 26 -6 54 h-60 q-20 -28 -6 -54 z" fill="#B45309" />
      <path d="M66 96 h68" stroke="#FDE047" strokeWidth="4" />
      <path d="M70 104 q30 10 60 0" stroke="#16A34A" strokeWidth="3" fill="none" />
      {[80, 92, 100, 108, 120].map((x, i) => <circle key={x} cx={x} cy={120 + (i % 2) * 6} r="3" fill="#FDE047" />)}
      <path d="M60 152 h80" stroke="#7C2D12" strokeWidth="6" strokeLinecap="round" />
    </svg>
  );
}

function Diyas() {
  const xs = [30, 65, 100, 135, 170];
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      <g opacity=".9"><Fireworks colours={['#F59E0B', '#FDE047', '#E879F9', '#F97316']} /></g>
      {xs.map((x, i) => (
        <g key={x} transform={`translate(${x},138)`}>
          <circle cy="-14" r="16" fill="#FDBA74" opacity=".25" className="psk-pulse" style={{ animationDelay: `${i * 0.2}s` }} />
          <path d="M0 -26 q-6 8 -4 14 q4 4 8 0 q2 -6 -4 -14 z" fill="#FDE047" className="psk-flame" style={{ animationDelay: `${i * 0.15}s` }} />
          <path d="M0 -20 q-3 5 -2 8 q2 2 4 0 q1 -4 -2 -8 z" fill="#F97316" className="psk-flame" style={{ animationDelay: `${i * 0.15}s` }} />
          <path d="M-16 -10 h32 q-4 14 -16 14 q-12 0 -16 -14 z" fill="#B45309" />
          <path d="M-14 -8 h28" stroke="#FDE047" strokeWidth="2" />
          {[-8, 0, 8].map((d) => <circle key={d} cx={d} cy={-2} r="1.5" fill="#FDE047" />)}
        </g>
      ))}
    </svg>
  );
}

function Lamp() {
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      <circle cx="100" cy="40" r="34" fill="#FDE68A" opacity=".25" className="psk-pulse" style={{ transformOrigin: '100px 40px' }} />
      {[70, 100, 130].map((x, i) => (
        <g key={x}>
          <path d={`M${x} 30 q-7 10 -4 18 q4 4 8 0 q3 -8 -4 -18 z`} fill="#FDE047" className="psk-flame" style={{ animationDelay: `${i * 0.2}s` }} />
          <path d={`M${x} 38 q-3 5 -2 9 q2 2 4 0 q1 -4 -2 -9 z`} fill="#F97316" className="psk-flame" style={{ animationDelay: `${i * 0.2}s` }} />
        </g>
      ))}
      <path d="M60 50 q40 14 80 0 l-6 8 q-34 10 -68 0 z" fill="#CA8A04" />
      <rect x="96" y="58" width="8" height="70" fill="#CA8A04" />
      <ellipse cx="100" cy="80" rx="14" ry="5" fill="#EAB308" />
      <ellipse cx="100" cy="104" rx="10" ry="4" fill="#EAB308" />
      <path d="M74 150 q26 -26 52 0 z" fill="#CA8A04" />
      <path d="M100 8 l4 8 h-8 z" fill="#CA8A04" />
      {[30, 170].map((x, i) => (
        <g key={x} className="psk-swing" style={{ transformOrigin: `${x}px 0px`, animationDelay: `${i * 0.5}s` }}>
          <line x1={x} y1="0" x2={x} y2="110" stroke="#16A34A" strokeWidth="1.5" />
          {[20, 40, 60, 80, 100].map((y, j) => <circle key={y} cx={x} cy={y} r="7" fill={j % 2 ? '#FACC15' : '#F97316'} />)}
          <path d={`M${x} 110 q-6 10 0 18 q6 -8 0 -18`} fill="#16A34A" />
        </g>
      ))}
    </svg>
  );
}

function Eid() {
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      <g className="psk-glow" style={{ transformOrigin: '120px 50px' }}>
        <circle cx="120" cy="50" r="30" fill="#FDE68A" />
        <circle cx="134" cy="42" r="27" fill="#047857" />
      </g>
      {[[40, 30], [70, 18], [166, 24], [180, 70], [60, 60], [150, 96]].map(([x, y], i) => (
        <polygon key={i} points={`${x},${y - 5} ${x + 1.5},${y - 1.5} ${x + 5},${y} ${x + 1.5},${y + 1.5} ${x},${y + 5} ${x - 1.5},${y + 1.5} ${x - 5},${y} ${x - 1.5},${y - 1.5}`}
          fill="#FEF3C7" className="psk-blink" style={{ animationDelay: `${i * 0.4}s` }} />
      ))}
      {[[30, 70], [84, 96], [170, 60]].map(([x, len], i) => (
        <g key={x} className="psk-swing" style={{ transformOrigin: `${x}px 0px`, animationDelay: `${i * 0.6}s` }}>
          <line x1={x} y1="0" x2={x} y2={len} stroke="#FDE68A" strokeWidth="1" />
          <path d={`M${x - 8} ${len + 6} h16 l-3 -6 h-10 z`} fill="#CA8A04" />
          <rect x={x - 10} y={len + 6} width="20" height="26" rx="6" fill="#F59E0B" opacity=".9" />
          <rect x={x - 6} y={len + 10} width="12" height="18" rx="4" fill="#FEF3C7" className="psk-pulse" />
          <path d={`M${x - 8} ${len + 32} h16 l-4 6 h-8 z`} fill="#CA8A04" />
        </g>
      ))}
    </svg>
  );
}

function Flag() {
  const strips = Array.from({ length: 12 }, (_, i) => i);
  return (
    <svg viewBox="0 0 200 160" className="h-full w-full">
      {[[30, '#FF9933', 0], [60, '#fff', 1.2], [176, '#138808', 0.6]].map(([x, c, d]) => (
        <g key={String(x)} className="psk-rise" style={{ animationDelay: `${d}s` }}>
          <ellipse cx={Number(x)} cy="120" rx="10" ry="13" fill={String(c)} stroke="#0002" />
          <path d={`M${x} 133 q-4 8 2 16`} stroke="#fff8" fill="none" />
        </g>
      ))}
      <rect x="86" y="20" width="4" height="136" fill="#E5E7EB" />
      <circle cx="88" cy="18" r="4" fill="#F5B700" />
      {strips.map((i) => (
        <g key={i} className="psk-wave" style={{ animationDelay: `${-i * 0.12}s` }}>
          <rect x={90 + i * 7} y="24" width="7.5" height="16" fill="#FF9933" />
          <rect x={90 + i * 7} y="40" width="7.5" height="16" fill="#fff" />
          <rect x={90 + i * 7} y="56" width="7.5" height="16" fill="#138808" />
        </g>
      ))}
      <g className="psk-wave" style={{ animationDelay: `${-5.5 * 0.12}s` }}>
        <circle cx="132" cy="48" r="6.5" fill="none" stroke="#1E3A8A" strokeWidth="1.5" />
        <circle cx="132" cy="48" r="1.5" fill="#1E3A8A" />
      </g>
    </svg>
  );
}

const SCENES: Record<FestivalStyle, () => JSX.Element> = {
  christmas: Christmas, newyear: NewYear, pongal: Pongal, deepavali: Diyas, pooja: Lamp, eid: Eid, national: Flag,
};

/** Decorations hanging from the header ribbon: baubles, marigolds, lanterns or bunting. */
export function Hangers({ style }: { style: FestivalStyle }) {
  const n = 9;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full flex h-0 justify-around overflow-visible px-10">
      {Array.from({ length: n }, (_, i) => {
        const len = 10 + ((i * 7) % 18);
        return (
           <div key={i} className={cx('psk-swing relative', i % 2 === 1 && 'hidden sm:block')} style={{ transformOrigin: 'top center', animationDelay: `${(i % 4) * 0.35}s`, animationDuration: `${2.6 + (i % 3) * 0.5}s` }}>
            <div className="mx-auto w-px bg-black/20" style={{ height: len }} />
            <Hanger style={style} i={i} />
          </div>
        );
      })}
    </div>
  );
}

function Hanger({ style, i }: { style: FestivalStyle; i: number }) {
  const pick = <T,>(a: T[]) => a[i % a.length];
  switch (style) {
    case 'christmas':
    case 'newyear': {
      const c = pick(style === 'christmas' ? ['#E10613', '#F5B700', '#166534', '#38BDF8'] : ['#F5B700', '#A855F7', '#38BDF8', '#F43F5E']);
      return <svg width="16" height="20" viewBox="0 0 16 20" className="-mt-px block"><rect x="5" y="0" width="6" height="4" fill="#CA8A04" /><circle cx="8" cy="12" r="7" fill={c} /><circle cx="5.5" cy="9.5" r="2" fill="#fff8" /></svg>;
    }
    case 'pongal':
    case 'pooja':
      return <svg width="14" height="26" viewBox="0 0 14 26" className="-mt-px block"><circle cx="7" cy="5" r="5" fill="#F97316" /><circle cx="7" cy="14" r="5" fill="#FACC15" /><path d="M7 19 q-6 4 0 7 q6 -3 0 -7" fill="#16A34A" /></svg>;
    case 'deepavali':
    case 'eid': {
      const c = pick(style === 'eid' ? ['#F59E0B', '#FDE68A'] : ['#F97316', '#E879F9', '#FDE047']);
      return <svg width="16" height="24" viewBox="0 0 16 24" className="-mt-px block"><path d="M3 4 h10 l-2 -4 h-6 z" fill="#CA8A04" /><rect x="1" y="4" width="14" height="14" rx="5" fill={c} className="psk-pulse" /><path d="M4 18 h8 l-2 5 h-4 z" fill="#CA8A04" /></svg>;
    }
    case 'national':
      return <svg width="14" height="14" viewBox="0 0 14 14" className="-mt-px block"><polygon points="0,0 14,0 7,13" fill={pick(['#FF9933', '#fff', '#138808'])} stroke="#0001" /></svg>;
  }
}
