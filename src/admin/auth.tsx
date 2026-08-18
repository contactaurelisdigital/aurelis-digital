import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api } from './api';
import type { SessionUser } from '../../shared/types';
import type { NavItem } from '../../shared/permissions';

type AuthState = {
  user: SessionUser | null;
  navigation: NavItem[];
  loading: boolean;
  login: (loginId: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [navigation, setNavigation] = useState<NavItem[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = async () => {
    try {
      const data = await api.get<{ user: SessionUser; navigation: NavItem[] }>('/auth/me');
      setUser(data.user);
      setNavigation(data.navigation);
    } catch {
      setUser(null);
      setNavigation([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = async (loginId: string, password: string) => {
    const data = await api.post<{ user: SessionUser; navigation: NavItem[] }>('/auth/login', { login: loginId, password });
    setUser(data.user);
    setNavigation(data.navigation);
  };

  const logout = async () => {
    await api.post('/auth/logout');
    setUser(null);
    setNavigation([]);
  };

  return (
    <AuthContext.Provider value={{ user, navigation, loading, login, logout, refresh }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
