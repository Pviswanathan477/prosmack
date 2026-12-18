import { useEffect, useRef } from 'react';
import { LOOKS, useEffectsOn } from '../lib/festive';
import type { FestivalWindow } from '../../shared/festivals';

/**
 * Canvas overlay for celebration bursts: fireworks, confetti cannons and click sparkles.
 * It only animates while particles are alive, so it costs nothing at rest.
 * Fire one from anywhere with `celebrate({ x, y, size })` (coordinates in CSS pixels).
 */
type Shape = 'spark' | 'confetti' | 'star' | 'petal';
interface P { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; colour: string; shape: Shape; rot: number; vr: number; g: number; drag: number }
export interface BurstOpts { x: number; y: number; size?: 'small' | 'big'; kind?: 'firework' | 'cannon' }

const EVT = 'psk-burst';
export function celebrate(o: BurstOpts) {
  window.dispatchEvent(new CustomEvent<BurstOpts>(EVT, { detail: o }));
}

/** A show of several fireworks / confetti cannons across the screen. */
export function celebrateShow() {
  const w = window.innerWidth, h = window.innerHeight;
  [0, 350, 700, 1100, 1500].forEach((t, i) => setTimeout(() => celebrate({
    x: w * (0.2 + 0.6 * ((i * 0.37) % 1)), y: h * (0.18 + 0.2 * ((i * 0.53) % 1)), size: 'big',
  }), t));
}

function reducedMotion() {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
}

export function FestiveBurst({ festival }: { festival: FestivalWindow }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on] = useEffectsOn();
  const look = LOOKS[festival.style];

  useEffect(() => {
    if (!on || reducedMotion()) return;
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let parts: P[] = [];
    let raf = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = window.innerWidth * dpr; canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const fireworkStyle = ['deepavali', 'newyear', 'national', 'eid'].includes(festival.style);
    const shapeFor = (): Shape => festival.style === 'christmas' ? (Math.random() < 0.5 ? 'star' : 'spark')
      : festival.style === 'pongal' || festival.style === 'pooja' ? (Math.random() < 0.6 ? 'petal' : 'confetti')
      : fireworkStyle ? 'spark' : 'confetti';

    const add = (o: BurstOpts) => {
      const big = o.size === 'big';
      const kind = o.kind ?? (fireworkStyle ? 'firework' : 'cannon');
      const n = big ? 90 : 18;
      for (let i = 0; i < n; i++) {
        const a = kind === 'firework' ? (Math.PI * 2 * i) / n + Math.random() * 0.2 : -Math.PI / 2 + (Math.random() - 0.5) * 1.8;
        const sp = (big ? 3 + Math.random() * 4 : 1.5 + Math.random() * 2.5) * (kind === 'cannon' ? 1.6 : 1);
        const max = big ? 70 + Math.random() * 50 : 35 + Math.random() * 25;
        const shape = shapeFor();
        parts.push({
          x: o.x, y: o.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: max, max,
          size: shape === 'spark' ? 1.6 + Math.random() * 1.6 : 3 + Math.random() * 4,
          colour: look.colours[Math.floor(Math.random() * look.colours.length)], shape,
          rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3,
          g: shape === 'spark' ? 0.04 : 0.09, drag: shape === 'spark' ? 0.975 : 0.985,
        });
      }
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const star = (r: number) => {
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 ? r * 0.45 : r; const a = (Math.PI * i) / 5;
        ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath(); ctx.fill();
    };

    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      parts = parts.filter((p) => p.life > 0);
      for (const p of parts) {
        p.vx *= p.drag; p.vy = p.vy * p.drag + p.g; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life--;
        const t = p.life / p.max;
        ctx.globalAlpha = Math.min(1, t * 1.6);
        ctx.fillStyle = p.colour;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
        if (p.shape === 'spark') {
          ctx.shadowColor = p.colour; ctx.shadowBlur = 8;
          ctx.beginPath(); ctx.arc(0, 0, p.size, 0, Math.PI * 2); ctx.fill();
          // short trail
          ctx.globalAlpha *= 0.4; ctx.fillRect(-p.vx * 3, -p.vy * 3, 1.5, 1.5);
        } else if (p.shape === 'star') { ctx.shadowColor = p.colour; ctx.shadowBlur = 6; star(p.size); }
        else if (p.shape === 'petal') { ctx.beginPath(); ctx.ellipse(0, 0, p.size, p.size * 0.5, 0, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.size / 2, -p.size, p.size, p.size * 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      raf = parts.length ? requestAnimationFrame(tick) : 0;
      if (!raf) ctx.clearRect(0, 0, canvas.width, canvas.height);
    };

    const onBurst = (e: Event) => add((e as CustomEvent<BurstOpts>).detail);
    // Little sparkle wherever someone clicks or taps.
    const onClick = (e: PointerEvent) => { if (e.isPrimary) add({ x: e.clientX, y: e.clientY, size: 'small', kind: 'firework' }); };
    window.addEventListener(EVT, onBurst);
    window.addEventListener('pointerdown', onClick, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(EVT, onBurst);
      window.removeEventListener('pointerdown', onClick);
      window.removeEventListener('resize', resize);
    };
  }, [on, festival.style, look]);

  if (!on) return null;
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[70] h-full w-full" />;
}
