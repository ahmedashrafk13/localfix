import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, onUnauthorized } from '../lib/api.js';
import { disablePush } from '../lib/push.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await api.get('/auth/me');
      setUser(res.user);
      return res.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // If any request comes back 401 the session has ended (expired, suspended or signed out elsewhere).
  useEffect(() => onUnauthorized(() => setUser(null)), []);

  const login = useCallback(async (email, password) => {
    const res = await api.post('/auth/login', { email, password });
    // With two-step verification on, the server answers with a ticket instead of a session.
    if (res.twoFactorRequired) return { twoFactorRequired: true, ticket: res.ticket };
    setUser(res.user);
    return res.user;
  }, []);

  const verifyTwoFactor = useCallback(async (ticket, code) => {
    const res = await api.post('/auth/2fa/verify', { ticket, code });
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(async (payload) => {
    const res = await api.post('/auth/register', payload);
    setUser(res.user);
    return res;
  }, []);

  const logout = useCallback(async () => {
    try {
      // A signed-out browser must stop receiving this account's notifications.
      await disablePush();
      await api.post('/auth/logout');
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(
    () => ({ user, ready, setUser, refresh, login, verifyTwoFactor, register, logout }),
    [user, ready, refresh, login, verifyTwoFactor, register, logout]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}

export function dashboardPath(user) {
  if (!user) return '/login';
  if (user.role === 'admin') return '/admin';
  if (user.role === 'provider') return '/provider';
  return '/customer';
}
