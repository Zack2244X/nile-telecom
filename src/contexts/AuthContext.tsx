import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  AuthUser,
  getInMemoryUser,
  loginRequest,
  logoutRequest,
  performSingleFlightRefresh,
  registerRequest,
  RegisterPayload,
  subscribeAuthChange,
} from '../lib/apiClient';
import { queryClient } from '../lib/queryClient';

interface AuthContextValue {
  user: AuthUser | null;
  booting: boolean;
  isOnline: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (payload: RegisterPayload) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => getInMemoryUser());
  const [booting, setBooting] = useState(true);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  useEffect(() => {
    const unsub = subscribeAuthChange((next) => setUser(next));

    let mounted = true;
    (async () => {
      try {
        const hasSessionHint = typeof document !== 'undefined' && document.cookie.includes('nile_has_session=1');
        if (hasSessionHint) {
          // Silent single-flight session restore on boot/reload before rendering protected routes
          const restored = await performSingleFlightRefresh();
          if (mounted && restored) {
            setUser(restored.user);
          }
        }
      } finally {
        if (mounted) setBooting(false);
      }
    })();

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      mounted = false;
      unsub();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const login = async (email: string, password: string) => {
    queryClient.clear();
    const logged = await loginRequest(email, password);
    setUser(logged);
    return logged;
  };

  const register = async (payload: RegisterPayload) => {
    queryClient.clear();
    const created = await registerRequest(payload);
    setUser(created);
    return created;
  };

  const logout = async () => {
    await logoutRequest();
    queryClient.clear();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, booting, isOnline, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
