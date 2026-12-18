import { useEffect, useState, type ReactNode } from 'react';
import { UpdateBanner } from './UpdateBanner';
import { PushPrompt } from './PushPrompt';
import { EffectsToggle, FestiveBanner, FestiveEffects, Lights, SantaHat } from './Festive';
import { currentFestival, LOOKS } from '../lib/festive';
import { FestiveBurst } from './FestiveBurst';
import { Hangers } from './FestiveScenes';
import { BirthdayPrompt } from './BirthdayPrompt';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, Briefcase, CalendarDays, FileCheck2, ChevronsLeft, ChevronsRight, ClipboardList, Clock, FolderOpen, LayoutDashboard, Lightbulb, LogOut,
  Menu, Newspaper, PieChart, Settings2, ShieldCheck, Sparkles, UserCircle2, Users, X,
} from 'lucide-react';
import { useAuth, useUser } from '../lib/auth';
import { cx } from '../lib/format';
import { Avatar, IconButton } from './ui';
import { NotificationDrawer } from './NotificationDrawer';
import { CopilotDrawer } from './CopilotDrawer';
import { api } from '../lib/api';
import type { AdminFeature, EmployeeFeature } from '../../shared/types';

interface NavItem { to: string; label: string; icon: typeof Bell; show: boolean; end?: boolean }

export function Logo({ light, compact, className }: { light?: boolean; compact?: boolean; className?: string }) {
  const xmas = currentFestival()?.style === 'christmas';
  if (compact) {
    return (
      <div className={cx('relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white p-1.5 shadow-[0_6px_20px_-8px_rgba(225,6,19,.6)]', className)}>
        <img src="/brand/mark.png" alt="Prosmack" className="h-full w-auto object-contain" />
        {xmas && <SantaHat className="absolute -right-3 -top-4 h-7 w-8 rotate-[18deg]" />}
      </div>
    );
  }
  return (
    <span className="relative inline-block">
      <img
        src={light ? '/brand/logo-light.png' : '/brand/logo.png'}
        alt="Prosmack — Branding Redefined"
        className={cx('h-10 w-auto select-none object-contain', className)}
        draggable={false}
      />
      {xmas && <SantaHat className="absolute -left-3 -top-3.5 h-6 w-7 -rotate-[20deg]" />}
    </span>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const user = useUser();
  const { can, logout, unread, setUnread } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false); // closed by default on mobile
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('psk_sidebar') === '1'; } catch { return false; } });
  const [bellOpen, setBellOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const isNews = loc.pathname.startsWith('/newsroom');
  const f = (admin?: AdminFeature, employee?: EmployeeFeature) => can({ admin, employee });
  const mgr = user.role !== 'employee';
  // Festival look only during a festival window (shared/festivals.ts); normal theme otherwise.
  const fest = currentFestival();
  const look = fest ? LOOKS[fest.style] : null;
  const xmas = fest?.style === 'christmas';

  useEffect(() => { setMobileOpen(false); setMenuOpen(false); }, [loc.pathname]);
  useEffect(() => { try { localStorage.setItem('psk_sidebar', collapsed ? '1' : '0'); } catch { /* ignore */ } }, [collapsed]);

  // Poll notifications + fire the timezone-aware 12 PM reminder check.
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        if (user.role === 'employee') await api('/notifications/check-reminder', { method: 'POST', body: {} });
        const r = await api<{ unread: number }>('/notifications');
        if (alive) setUnread(r.unread);
      } catch { /* offline */ }
    };
    void tick();
    const id = setInterval(tick, 60_000);
    const onVis = () => document.visibilityState === 'visible' && tick();
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [user.role, setUnread]);

  const crm: NavItem[] = [
    { to: '/crm', label: 'Dashboard', icon: LayoutDashboard, show: true, end: true },
    { to: '/crm/tasks', label: mgr ? 'Tasks & Review' : 'My Tasks', icon: ClipboardList, show: f('tasks', 'tasks') },
    { to: '/crm/upcoming', label: 'Upcoming Projects', icon: Lightbulb, show: mgr && f('tasks') },
    { to: '/crm/schedule', label: 'Weekly Schedule', icon: CalendarDays, show: f('schedules', 'schedule') },
    { to: '/crm/attendance', label: 'Attendance', icon: Clock, show: f('attendance', 'attendance') },
    { to: '/crm/reports', label: '12 PM Reports', icon: Briefcase, show: f('reports', 'reports') },
    { to: '/crm/work-report', label: mgr ? 'Work Reports (5 PM)' : 'Daily Work Report', icon: FileCheck2, show: f('workReports', 'workReports') },
    { to: '/crm/analytics', label: 'Analytics', icon: PieChart, show: mgr && f('analytics') },
    { to: '/crm/team', label: user.role === 'developer' ? 'Accounts' : 'Employees', icon: Users, show: user.role === 'developer' || f('manageEmployees') },
    { to: '/crm/files', label: 'Project Files', icon: FolderOpen, show: f('drive', 'drive') },
  ];
  const other: NavItem[] = [
    { to: '/newsroom', label: 'Intelligence Newsroom', icon: Newspaper, show: f('newsroom', 'newsroom') },
    { to: '/developer', label: 'Developer Console', icon: ShieldCheck, show: user.role === 'developer' },
    { to: '/account', label: 'Account & Security', icon: Settings2, show: true },
  ];

  const renderNav = (items: NavItem[], compact: boolean) => items.filter((i) => i.show).map((i) => (
    <NavLink key={i.to} to={i.to} end={i.end} title={compact ? i.label : undefined}
      className={({ isActive }) => cx('group relative flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition',
        isActive ? 'bg-white/10 text-white' : 'text-white/55 hover:bg-white/5 hover:text-white', compact && 'justify-center px-0')}>
      {({ isActive }) => (<>
        {isActive && <span className={cx('absolute left-0 top-2 bottom-2 w-[3px] rounded-r-full', xmas ? 'psk-candy' : 'bg-crimson')} />}
        <i.icon className={cx('h-[18px] w-[18px] shrink-0', isActive && 'text-crimson')} />
        {!compact && <span className="truncate">{i.label}</span>}
      </>)}
    </NavLink>
  ));

  const sidebar = (compact: boolean) => (
    <div className={cx('relative flex h-full flex-col', look ? cx('bg-gradient-to-b', look.panel) : 'bg-obsidian')}>
      {look && <Lights look={look} className="absolute inset-x-2 top-0" count={compact ? 5 : 14} />}
      <div className={cx('flex h-16 items-center px-4', compact ? 'justify-center' : 'justify-between')}>
        <Logo light compact={compact} className={compact ? undefined : "h-8"} />
        <IconButton label="Close menu" className="text-white/60 hover:bg-white/10 hover:text-white lg:hidden" onClick={() => setMobileOpen(false)}><X className="h-5 w-5" /></IconButton>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
        <div>
          {!compact && <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[.2em] text-white/30">Office CRM</p>}
          <div className="space-y-0.5">{renderNav(crm, compact)}</div>
        </div>
        <div>
          {!compact && <p className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[.2em] text-white/30">Intelligence & System</p>}
          <div className="space-y-0.5">{renderNav(other, compact)}</div>
        </div>
      </nav>
      <div className="border-t border-white/[.08] p-3">
        {fest && look && !compact && <p className={cx('mb-1 truncate px-2 text-[11px] font-semibold', look.accent)}>{look.emoji} {fest.name} greetings from Prosmack</p>}
        <div className={cx('flex items-center gap-3 rounded-xl p-2', compact && 'justify-center')}>
          <Avatar name={user.name} size={34} dark />
          {!compact && (
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-white">{user.name}</p>
              <p className="truncate text-[11px] capitalize text-white/45">{user.role === 'developer' ? 'Master Controller' : user.role}</p>
            </div>
          )}
        </div>
        <button onClick={() => setCollapsed((c) => !c)} className="mt-1 hidden min-h-[40px] w-full items-center justify-center gap-2 rounded-xl text-xs font-semibold text-white/40 hover:bg-white/5 hover:text-white lg:flex">
          {compact ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-gallery">
      {/* Desktop sidebar */}
      <aside className={cx('fixed inset-y-0 left-0 z-40 hidden transition-all duration-300 lg:block', collapsed ? 'w-[76px]' : 'w-64')}>{sidebar(collapsed)}</aside>
      {/* Mobile off-canvas */}
      <div className={cx('fixed inset-0 z-50 lg:hidden', mobileOpen ? 'pointer-events-auto' : 'pointer-events-none')}>
        <div className={cx('absolute inset-0 bg-obsidian/50 transition-opacity', mobileOpen ? 'opacity-100' : 'opacity-0')} onClick={() => setMobileOpen(false)} />
        <aside className={cx('absolute inset-y-0 left-0 w-[82%] max-w-[300px] transition-transform duration-300', mobileOpen ? 'translate-x-0' : '-translate-x-full')}>{sidebar(false)}</aside>
      </div>

      <div className={cx('transition-all duration-300', collapsed ? 'lg:pl-[76px]' : 'lg:pl-64')}>
        <header className="sticky top-0 z-30 border-b border-black/[.06] bg-white/85 backdrop-blur-md pt-[env(safe-area-inset-top)]">
          <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-2 px-3 sm:px-6">
            <IconButton label="Open menu" className="lg:hidden" onClick={() => setMobileOpen(true)}><Menu className="h-5 w-5" /></IconButton>
            <div className="lg:hidden"><Logo compact /></div>
            <div className="ml-1 hidden rounded-full bg-gallery p-1 sm:flex">
              <button onClick={() => nav('/crm')} className={cx('min-h-[36px] rounded-full px-4 text-sm font-semibold transition', !isNews ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian')}>Office CRM</button>
              {f('newsroom', 'newsroom') && (
                <button onClick={() => nav('/newsroom')} className={cx('min-h-[36px] rounded-full px-4 text-sm font-semibold transition', isNews ? 'bg-obsidian text-white' : 'text-obsidian/60 hover:text-obsidian')}>Newsroom</button>
              )}
            </div>
            <div className="flex-1" />
            {fest && <EffectsToggle festival={fest} />}
            {f('copilot', 'copilot') && (
              <button onClick={() => setCopilotOpen(true)} className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-obsidian px-3 text-sm font-semibold text-white hover:bg-obsidian-700 sm:px-4">
                <Sparkles className="h-4 w-4 text-crimson" /><span className="hidden sm:inline">Copilot</span>
              </button>
            )}
            <IconButton label="Notifications" className="relative" onClick={() => setBellOpen(true)}>
              <Bell className="h-5 w-5" />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-crimson px-1 text-[10px] font-bold text-white ring-2 ring-white">{unread > 99 ? '99+' : unread}</span>}
            </IconButton>
            <div className="relative">
              <button onClick={() => setMenuOpen((m) => !m)} className="flex min-h-[44px] items-center gap-2 rounded-xl px-1.5 hover:bg-black/5" aria-label="Account menu">
                <Avatar name={user.name} size={32} />
              </button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                  <div className="absolute right-0 z-50 mt-2 w-60 rounded-2xl border border-black/5 bg-white p-2 shadow-xl animate-in">
                    <div className="px-3 py-2">
                      <p className="truncate text-sm font-semibold">{user.name}</p>
                      <p className="truncate text-xs text-obsidian/50">{user.loginId}</p>
                    </div>
                    <button onClick={() => nav('/account')} className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 text-sm hover:bg-gallery"><UserCircle2 className="h-4 w-4" /> Account & password</button>
                    <button onClick={() => void logout()} className="flex min-h-[44px] w-full items-center gap-2 rounded-xl px-3 text-sm text-crimson hover:bg-crimson-50"><LogOut className="h-4 w-4" /> Sign out</button>
                  </div>
                </>
              )}
            </div>
          </div>
          {fest && look && <div aria-hidden className="relative h-[3px] w-full" style={{ background: look.ribbon }}><Hangers style={fest.style} /></div>}
        </header>
        <main className="mx-auto max-w-[1400px] px-4 py-6 pb-24 sm:px-6 sm:py-8"><UpdateBanner /><PushPrompt />{user.role !== 'developer' && !user.mustChangePassword && <BirthdayPrompt />}{fest && loc.pathname === '/crm' && <FestiveBanner festival={fest} name={user.name} />}{children}</main>
      </div>

      {fest && <FestiveEffects festival={fest} />}
      {fest && <FestiveBurst festival={fest} />}
      <NotificationDrawer open={bellOpen} onClose={() => setBellOpen(false)} />
      {f('copilot', 'copilot') && <CopilotDrawer open={copilotOpen} onClose={() => setCopilotOpen(false)} workspace={isNews ? 'newsroom' : 'crm'} />}
    </div>
  );
}
