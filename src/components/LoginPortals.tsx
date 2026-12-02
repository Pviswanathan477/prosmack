import React, { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Lock } from 'lucide-react';
import studioHeroImg from '../assets/images/login_studio_hero_1796190964258.jpg';
import { apiRequest } from '../lib/api';
import { loadSealedCheckpoint, saveSealedCheckpoint } from '../lib/workspaceCache';
import { UserAccount } from '../types';
import { ProsmackLogo } from './ProsmackLogo';

interface LoginPortalsProps {
  onAuthenticated: (token: string, user: UserAccount) => void;
  sessionNotice?: string | null;
}

export const LoginPortals: React.FC<LoginPortalsProps> = ({ onAuthenticated, sessionNotice }) => {
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!loginId.trim() || !password) {
      setError('Please enter both your Login ID and password.');
      return;
    }
    setSubmitting(true);
    try {
      const cached = await loadSealedCheckpoint();
      const res = await apiRequest<{
        token: string;
        user: UserAccount;
        savedAt?: number;
        sealedCheckpoint?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          loginId: loginId.trim(),
          password,
          ...(cached?.checkpoint ? { sealedCheckpoint: cached.checkpoint } : {}),
        }),
      });
      if (res.sealedCheckpoint && typeof res.savedAt === 'number') {
        void saveSealedCheckpoint(res.sealedCheckpoint, res.savedAt);
      }
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-neutral-950 grid grid-cols-1 lg:grid-cols-12">
      {/* Left 7 Columns: Full-Height Editorial Architectural Studio Showcase */}
      <aside className="relative hidden lg:flex lg:col-span-7 flex-col justify-between overflow-hidden bg-[#0D0E12] p-12 xl:p-16 text-white">
        {!heroImgFailed ? (
          <img
            src={studioHeroImg}
            alt="Prosmack architectural branding studio and intelligence newsroom desk"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-80"
          />
        ) : (
          <div
            aria-hidden="true"
            className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(225,6,19,0.22),transparent_55%),linear-gradient(160deg,#0E0F14_0%,#191B22_100%)]"
          />
        )}

        {/* Measured Contrast Scrim for 4.5:1+ Legibility */}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#090A0D]/95 via-[#090A0D]/60 to-[#090A0D]/35"
        />

        {/* Top Editorial Masthead Marker */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="inline-flex items-center gap-3">
            <span className="h-2.5 w-2.5 bg-[#E10613]" aria-hidden="true" />
            <span className="font-display text-sm font-bold tracking-wide text-white">
              Prosmack Operating System
            </span>
          </div>
          <span className="font-mono text-xs text-white/60 tabular-nums">
            {new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
          </span>
        </div>

        {/* Center-Bottom Editorial Statement */}
        <div className="relative z-10 max-w-xl space-y-8">
          <div className="space-y-4">
            <p className="text-xs font-semibold text-[#FF6B74] tracking-wide">
              Office CRM · Google Drive · Strategic Newsroom
            </p>
            <h1 className="font-display text-4xl xl:text-5xl font-extrabold leading-[1.08] tracking-tight text-white">
              One disciplined workspace for creative operations and daily intelligence.
            </h1>
            <p className="text-sm leading-relaxed text-white/75 max-w-lg">
              Coordinate deliverables, daily shift attendance, and organized Google Drive project files alongside live Tamil &amp; English strategic news briefings.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-6 border-t border-white/15 pt-6">
            <div>
              <p className="font-display text-sm font-bold text-white">Office CRM</p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">
                Tasks, reviews, 12 PM reports &amp; shift calendars
              </p>
            </div>
            <div>
              <p className="font-display text-sm font-bold text-white">Google Drive</p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">
                Project-named folders &amp; in-app document viewer
              </p>
            </div>
            <div>
              <p className="font-display text-sm font-bold text-white">Prosmack AI</p>
              <p className="mt-1 text-xs leading-relaxed text-white/65">
                Live streaming workspace &amp; newsroom copilot
              </p>
            </div>
          </div>
        </div>
      </aside>

      {/* Right 5 Columns: Crisp Gallery-White Sign-In Workspace */}
      <div className="lg:col-span-5 flex min-h-screen flex-col bg-white px-6 py-6 sm:px-10 lg:px-14">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-4">
          <ProsmackLogo size="md" />
        </header>

        {/* Centered Sign-In Form */}
        <main className="mx-auto my-auto w-full max-w-sm py-12 animate-fade-in-up">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#E10613]">
              <Lock className="h-3.5 w-3.5" />
              <span>Workspace Access</span>
            </div>
            <h2 className="font-display text-3xl font-extrabold tracking-tight text-neutral-950">
              Sign in to Prosmack
            </h2>
            <p className="text-sm text-neutral-500">
              Enter your assigned Login ID and password to open your role workspace.
            </p>
          </div>

          <form onSubmit={handleLogin} className="mt-8 space-y-5">
            {!error && sessionNotice && (
              <div
                role="status"
                className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
              >
                {sessionNotice}
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#E10613]/30 bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#B5000E]"
              >
                {error}
              </div>
            )}

            <div>
              <label htmlFor="login-id" className="block text-xs font-semibold text-neutral-800">
                Login ID
              </label>
              <input
                id="login-id"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="Enter Login ID"
                className="mt-1.5 w-full min-h-[46px] rounded-xl border border-neutral-300 bg-[#FAFAFB] px-3.5 py-2.5 text-sm text-neutral-950 placeholder:text-neutral-400 focus:border-[#E10613] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-neutral-800">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter Password"
                  className="w-full min-h-[46px] rounded-xl border border-neutral-300 bg-[#FAFAFB] pl-3.5 pr-11 py-2.5 text-sm text-neutral-950 placeholder:text-neutral-400 focus:border-[#E10613] focus:bg-white focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-neutral-400 hover:text-neutral-800 transition-colors cursor-pointer"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#E10613] px-5 py-3 text-sm font-semibold text-white shadow-[0_2px_10px_rgba(225,6,19,0.22)] hover:bg-[#B5000E] disabled:opacity-60 transition-colors cursor-pointer"
            >
              <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </main>
      </div>
    </div>
  );
};
