'use client';
import { createContext, useContext, useState, useEffect, ReactNode } from 'react';

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  avatar: string | null;
}

/** What the login page shows next: the dashboard, the 2FA code box, or the 2FA setup. */
export type LoginResult =
  | { step: 'done'; user: AdminUser }
  | { step: 'mfa'; message: string }
  | { step: 'mfa-setup'; setupToken: string };

const ADMIN_ROLES = ['SUPER_ADMIN', 'OPERATIONS_ADMIN', 'SUPPORT_ADMIN', 'SOCIAL_MEDIA', 'STAFF'];

interface AuthContextType {
  user: AdminUser | null;
  loading: boolean;
  login: (email: string, password: string, mfaCode?: string) => Promise<LoginResult>;
  completeMfaSetup: (setupToken: string, code: string, emailCode: string) => Promise<AdminUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/auth/me')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data?.data?.user) setUser(data.data.user);
        else if (data?.data) setUser(data.data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const acceptUser = (u: AdminUser): AdminUser => {
    if (!ADMIN_ROLES.includes(u.role)) throw new Error('Access denied. Admin account required.');
    setUser(u);
    return u;
  };

  const login = async (email: string, password: string, mfaCode?: string): Promise<LoginResult> => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(mfaCode ? { email, password, mfaCode } : { email, password }),
    });

    const data = await res.json();
    if (!res.ok) {
      const hint = (data.errors?.[0] ?? {}) as { requiresMfa?: boolean; requiresMfaSetup?: boolean; setupToken?: string };
      if (hint.requiresMfaSetup && hint.setupToken) return { step: 'mfa-setup', setupToken: hint.setupToken };
      if (hint.requiresMfa) return { step: 'mfa', message: mfaCode ? data.message : '' };
      throw new Error(data.message ?? 'Login failed');
    }
    return { step: 'done', user: acceptUser(data.data.user as AdminUser) };
  };

  const completeMfaSetup = async (setupToken: string, code: string, emailCode: string): Promise<AdminUser> => {
    const res = await fetch('/api/auth/mfa/enroll/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupToken, code, emailCode }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? 'Could not turn on two-factor sign-in');
    return acceptUser(data.data.user as AdminUser);
  };

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, completeMfaSetup, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
