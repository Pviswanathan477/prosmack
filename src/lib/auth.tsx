import { currentSubscription, syncPushSubscription } from './push';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { AdminFeature, EmployeeFeature, FeatureFlags, PublicUser } from '../../shared/types';

interface AuthState {
  user: PublicUser | null;
  features: FeatureFlags | null;
  unread: number;
  ai: { provider: string | null; model: string | null };
  loading: boolean;
  refresh: () => Promise<void>;
  setSession: (u: PublicUser, f: FeatureFlags) => void;
  logout: () => Promise<void>;
  setUnread: (n: number) => void;
  can: (spec: { admin?: AdminFeature; employee?: EmployeeFeature }) => boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [features, setFeatures] = useState<FeatureFlags | null>(null);
  const [unread, setUnread] = useState(0);
  const [ai, setAi] = useState<{ provider: string | null; model: string | null }>({ provider: null, model: null });
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const me = await api<{ user: PublicUser; features: FeatureFlags; unread: number; ai: any }>('/auth/me');
      setUser(me.user); setFeatures(me.features); setUnread(me.unread); setAi(me.ai);
    } catch {
      setUser(null);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const onUnauth = () => setUser(null);
    window.addEventListener('prosmack:unauthorized', onUnauth);
    return () => window.removeEventListener('prosmack:unauthorized', onUnauth);
  }, []);

  // Re-link this device's notification subscription to whoever is signed in.
  useEffect(() => { if (user?.id) void syncPushSubscription(); }, [user?.id]);

  const logout = useCallback(async () => {
    // Stop pushes for this account on this device (they may contain work details), keep browser permission.
    const sub = await currentSubscription().catch(() => null);
    if (sub) await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
    await api('/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    setUser(null);
  }, []);

  const can = useCallback((spec: { admin?: AdminFeature; employee?: EmployeeFeature }) => {
    if (!user || !features) return false;
    if (user.role === 'developer') return true;
    if (user.role === 'admin') return !!spec.admin && features.admin[spec.admin];
    return !!spec.employee && features.employee[spec.employee];
  }, [user, features]);

  return (
    <Ctx.Provider value={{ user, features, unread, ai, loading, refresh, setSession: (u, f) => { setUser(u); setFeatures(f); void refresh(); }, logout, setUnread, can }}>
      {children}
    </Ctx.Provider>
  );
}

export function useAuth(): AuthState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
export function useUser(): PublicUser {
  const { user } = useAuth();
  if (!user) throw new Error('No user');
  return user;
}
