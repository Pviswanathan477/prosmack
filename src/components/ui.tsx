import { forwardRef, useEffect, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Loader2, X } from 'lucide-react';
import { cx, initials } from '../lib/format';
import type { TaskStatus } from '../../shared/types';
import { currentFestival, LOOKS } from '../lib/festive';
import { Character, pickIndex } from './FestiveCharacters';

type Variant = 'primary' | 'dark' | 'ghost' | 'outline' | 'danger';
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean; size?: 'sm' | 'md'; icon?: ReactNode }>(
  ({ variant = 'primary', loading, size = 'md', icon, className, children, disabled, ...rest }, ref) => (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cx(
        'inline-flex min-h-[44px] select-none items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-3 text-sm' : 'px-4 text-sm',
        variant === 'primary' && 'bg-crimson text-white shadow-sm hover:bg-crimson-600',
        variant === 'dark' && 'bg-obsidian text-white hover:bg-obsidian-700',
        variant === 'ghost' && 'text-obsidian hover:bg-black/5',
        variant === 'outline' && 'border border-black/10 bg-white text-obsidian hover:border-black/20 hover:bg-gallery',
        variant === 'danger' && 'border border-crimson/20 bg-crimson-50 text-crimson hover:bg-crimson-100',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  ),
);

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} className={cx('inline-flex h-11 w-11 items-center justify-center rounded-xl text-obsidian/70 transition hover:bg-black/5 hover:text-obsidian', className)} {...rest}>
      {children}
    </button>
  );
}

export function Card({ className, children, festive = true, style, ...rest }: { className?: string; children: ReactNode; festive?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  const id = useId();
  // During a festival: a ribbon along the top edge, a swinging character on the corner and a festive hover glow.
  const fest = festive ? currentFestival() : null;
  if (!fest) return <div className={cx('rounded-2xl border border-black/[.06] bg-white shadow-card', className)} style={style} {...rest}>{children}</div>;
  const look = LOOKS[fest.style];
  return (
    <div className={cx('psk-card-fest relative rounded-2xl border border-black/[.06] bg-white shadow-card', className)}
      style={{ ...style, ['--fest-glow' as string]: `${look.colours[0]}66` }} {...rest}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[3px] rounded-t-2xl opacity-80" style={{ background: look.ribbon }} />
      <Character style={fest.style} index={pickIndex(id)} bob={false}
        className="psk-swing psk-corner absolute -left-3 -top-4 z-[1] h-9 w-9 drop-shadow-sm" />
      {children}
    </div>
  );
}

export function CardHeader({ title, subtitle, action, icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-black/[.06] px-5 py-4">
      <div className="flex min-w-0 items-center gap-3">
        {icon && <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gallery text-obsidian">{icon}</div>}
        <div className="min-w-0">
          <h3 className="truncate text-[15px] font-semibold text-obsidian">{title}</h3>
          {subtitle && <p className="text-xs text-obsidian/50">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export function PageHeader({ eyebrow, title, subtitle, actions }: { eyebrow?: string; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const fest = currentFestival();
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        {eyebrow && <p className="mb-1 text-[11px] font-bold uppercase tracking-[.18em] text-crimson">{eyebrow}</p>}
        <h1 className="font-serif text-[28px] font-bold leading-tight text-obsidian sm:text-[32px]">
          {title}
          {fest && <Character style={fest.style} index={pickIndex(title) + 1} className="ml-2 h-9 w-9 align-[-6px] sm:h-11 sm:w-11" />}
        </h1>
        {subtitle && <p className="mt-1 text-sm text-obsidian/55">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const badgeTones = {
  gray: 'bg-black/[.05] text-obsidian/70',
  red: 'bg-crimson-50 text-crimson',
  green: 'bg-emerald-50 text-emerald-700',
  amber: 'bg-amber-50 text-amber-700',
  blue: 'bg-sky-50 text-sky-700',
  violet: 'bg-violet-50 text-violet-700',
  dark: 'bg-obsidian text-white',
};
export function Badge({ tone = 'gray', children, className }: { tone?: keyof typeof badgeTones; children: ReactNode; className?: string }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold', badgeTones[tone], className)}>{children}</span>;
}

export const STATUS_META: Record<TaskStatus, { label: string; tone: keyof typeof badgeTones }> = {
  assigned: { label: 'Assigned', tone: 'blue' },
  in_progress: { label: 'In Progress', tone: 'amber' },
  submitted: { label: 'Submitted', tone: 'violet' },
  approved: { label: 'Approved', tone: 'green' },
  correction: { label: 'Correction Requested', tone: 'red' },
  trashed: { label: 'Trash', tone: 'gray' },
};
export function StatusBadge({ status }: { status: TaskStatus }) {
  const m = STATUS_META[status];
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

export function Avatar({ name, size = 36, dark }: { name: string; size?: number; dark?: boolean }) {
  return (
    <div style={{ width: size, height: size, fontSize: size * 0.38 }}
      className={cx('flex shrink-0 items-center justify-center rounded-full font-bold', dark ? 'bg-white/10 text-white' : 'bg-obsidian text-white')}>
      {initials(name) || '?'}
    </div>
  );
}

export function Progress({ value, className, tone = 'crimson' }: { value: number; className?: string; tone?: 'crimson' | 'dark' | 'green' }) {
  return (
    <div className={cx('h-2 w-full overflow-hidden rounded-full bg-black/[.06]', className)} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={cx('h-full rounded-full transition-all', tone === 'crimson' ? 'bg-crimson' : tone === 'green' ? 'bg-emerald-500' : 'bg-obsidian')} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-obsidian/60">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-obsidian/45">{hint}</span>}
    </label>
  );
}

const inputCls = 'w-full min-h-[44px] rounded-xl border border-black/10 bg-white px-3.5 text-[15px] text-obsidian placeholder:text-obsidian/35 transition focus:border-obsidian focus:outline-none focus:ring-4 focus:ring-obsidian/5 sm:text-sm';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => <input ref={ref} className={cx(inputCls, className)} {...p} />);
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => <textarea ref={ref} className={cx(inputCls, 'py-2.5', className)} rows={p.rows ?? 4} {...p} />);
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, ref) => (
  <select ref={ref} className={cx(inputCls, 'appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-9', className)}
    style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%230D0E12' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }} {...p}>
    {children}
  </select>
));

export function Toggle({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="inline-flex min-h-[44px] items-center disabled:opacity-50">
      <span className={cx('relative h-6 w-11 rounded-full transition', checked ? 'bg-crimson' : 'bg-black/15')}>
        <span className={cx('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  );
}

export function Spinner({ label }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-12 text-sm text-obsidian/50"><Loader2 className="h-5 w-5 animate-spin" />{label}</div>;
}

export function Empty({ icon, title, message, action }: { icon?: ReactNode; title: string; message?: string; action?: ReactNode }) {
  const fest = currentFestival();
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {fest ? <Character style={fest.style} index={pickIndex(title)} className="mb-3 h-16 w-16" /> : icon && <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gallery text-obsidian/50">{icon}</div>}
      <p className="font-semibold text-obsidian">{title}</p>
      {message && <p className="mt-1 max-w-sm text-sm text-obsidian/50">{message}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorNote({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-crimson/15 bg-crimson-50 p-4 text-sm text-crimson">
      {error.message} {onRetry && <button className="ml-2 font-semibold underline" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-obsidian/50 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl animate-in', wide ? 'sm:max-w-4xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between gap-3 border-b border-black/[.06] px-5 py-3">
          <h2 className="min-w-0 truncate text-base font-semibold text-obsidian">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X className="h-5 w-5" /></IconButton>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-black/[.06] px-5 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title, children, width = 'sm:max-w-md', footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; width?: string; footer?: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  return (
    <div className={cx('fixed inset-0 z-[60] transition', open ? 'pointer-events-auto' : 'pointer-events-none')} aria-hidden={!open}>
      <div className={cx('absolute inset-0 bg-obsidian/40 transition-opacity', open ? 'opacity-100' : 'opacity-0')} onClick={onClose} />
      <aside className={cx('absolute right-0 top-0 flex h-full w-full flex-col bg-white shadow-2xl transition-transform duration-300', width, open ? 'translate-x-0' : 'translate-x-full')}>
        <div className="flex items-center justify-between gap-2 border-b border-black/[.06] px-4 py-2 pt-[max(.5rem,env(safe-area-inset-top))]">
          <div className="min-w-0 flex-1">{title}</div>
          <IconButton label="Close" onClick={onClose}><X className="h-5 w-5" /></IconButton>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
        {footer}
      </aside>
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
      {items.map((i) => (
        <button key={i.value} onClick={() => onChange(i.value)}
          className={cx('min-h-[40px] whitespace-nowrap rounded-full px-4 text-sm font-semibold transition', value === i.value ? 'bg-obsidian text-white' : 'bg-white text-obsidian/60 ring-1 ring-black/[.06] hover:text-obsidian')}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, icon, accent }: { label: string; value: ReactNode; hint?: ReactNode; icon?: ReactNode; accent?: boolean }) {
  const fest = currentFestival();
  return (
    <Card className={cx('overflow-hidden p-4 sm:p-5', fest && 'psk-card-fest relative', accent && '!border-obsidian !bg-obsidian text-white')} festive={false}>
      {fest && (<>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style={{ background: LOOKS[fest.style].ribbon }} />
        <Character style={fest.style} index={pickIndex(label)} className="absolute -bottom-1 right-1 h-9 w-9 opacity-75 sm:right-2 sm:h-12 sm:w-12 sm:opacity-90" />
      </>)}
      <div className="flex items-start justify-between gap-2">
        <p className={cx('text-[11px] font-bold uppercase tracking-wider', accent ? 'text-white/60' : 'text-obsidian/50')}>{label}</p>
        {icon && <span className={accent ? 'text-crimson' : 'text-obsidian/30'}>{icon}</span>}
      </div>
      <p className="mt-2 font-serif text-3xl font-bold">{value}</p>
      {hint && <p className={cx('mt-1 text-xs', accent ? 'text-white/50' : 'text-obsidian/45')}>{hint}</p>}
    </Card>
  );
}
