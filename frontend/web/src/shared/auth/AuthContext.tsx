import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AuthContext, type AuthContextValue } from './authContext.ts';
import { defaultAuthClient, type AuthClient } from './authClient.ts';
import { isAccessTokenExpiring } from './tokenStorage.ts';
import type { AuthSession, ProfileUpdate } from './types.ts';

import { safeDestination } from './destination.ts';

export interface AuthProviderProps {
  children: ReactNode;
  client?: AuthClient;
  /** Initial session override for SSR or isolated tests. */
  initialSession?: AuthSession | null;
}

/**
 * Provides CircleUp authentication state, single-flight token refresh, and logout across the web app.
 */
export function AuthProvider({ children, client = defaultAuthClient, initialSession }: AuthProviderProps) {
  useState(() => {
    if (initialSession !== undefined) client.setSession(initialSession);
    return null;
  });
  const snapshot = useCallback(() => client.getSession(), [client]);
  const session = useSyncExternalStore(client.subscribe, snapshot, snapshot);
  const sessionExpired = useSyncExternalStore(client.subscribe, client.hasExpired, client.hasExpired);
  const acknowledgeSessionExpired = useCallback(() => client.acknowledgeExpired(), [client]);
  const [isInitializing, setIsInitializing] = useState(() =>
    Boolean(session && isAccessTokenExpiring(session, 30)));
  const [notice, setNotice] = useState('');
  const destination = useRef<string | null>(null);
  const rememberDestination = useCallback((path: string) => {
    destination.current = safeDestination(path);
  }, []);
  const takeDestination = useCallback(() => {
    const path = destination.current;
    destination.current = null;
    return path;
  }, []);

  useEffect(() => {
    if (!session) return;
    const renew = () => {
      client.refresh().catch(() => undefined) // SessionExpiredDialog says so.
        .finally(() => setIsInitializing(false));
    };
    if (isInitializing && isAccessTokenExpiring(session, 30)) {
      renew();
      return;
    }
    const delay = Math.max(1000, session.expiresAtMs - Date.now() - 30000);
    const timer = window.setTimeout(renew, Math.min(delay, 2147483647));
    return () => window.clearTimeout(timer);
  }, [client, session, isInitializing]);

  const login = useCallback(async (request: Parameters<AuthClient['login']>[0]) => {
    const next = await client.login(request);
    setNotice('');
    return next;
  }, [client]);
  const register = useCallback(async (request: Parameters<AuthClient['register']>[0]) => {
    const next = await client.register(request);
    setNotice('');
    return next;
  }, [client]);
  const googleSignIn = useCallback(async (credential: string) => {
    const result = await client.googleSignIn(credential);
    if (result.kind === 'session') setNotice('');
    return result;
  }, [client]);
  const googleComplete = useCallback(async (request: Parameters<AuthClient['googleComplete']>[0]) => {
    const next = await client.googleComplete(request);
    setNotice('');
    return next;
  }, [client]);
  const refreshSession = useMemo(() => client.refresh.bind(client), [client]);
  const authorizedFetch = useMemo(() => client.authorizedFetch.bind(client), [client]);
  const profile = useCallback((update?: ProfileUpdate) => client.profile(update), [client]);
  const changePassword = useCallback(async (current: string, next: string) => {
    await client.changePassword(current, next);
    setNotice('Password changed. Sign in with your new password.');
  }, [client]);
  const forgotPassword = useCallback((email: string) => client.forgotPassword(email), [client]);
  const resetPassword = useCallback(async (token: string, next: string) => {
    await client.resetPassword(token, next);
    setNotice('');
  }, [client]);
  const logout = useCallback(async () => {
    try {
      return await client.logout();
    } catch (error) {
      setNotice('Signed out on this device. Server-side revocation could not be confirmed.');
      throw error;
    }
  }, [client]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      accessToken: session?.accessToken ?? null,
      isAuthenticated: Boolean(session?.accessToken && session.user && session.user.status === 'ACTIVE'),
      isAdmin: Boolean(session?.user && session.user.role === 'ADMIN' && session.user.status === 'ACTIVE'),
      isInitializing: Boolean(session && isInitializing),
      sessionExpired,
      acknowledgeSessionExpired,
      apiBaseUrl: client.apiBaseUrl,
      profile, changePassword, forgotPassword, resetPassword, rememberDestination, takeDestination,
      login,
      register,
      googleSignIn,
      googleComplete,
      logout,
      refreshSession,
      authorizedFetch,
    }),
    [session, isInitializing, sessionExpired, acknowledgeSessionExpired, profile, changePassword, forgotPassword, resetPassword, rememberDestination, takeDestination, client.apiBaseUrl, login, register, googleSignIn, googleComplete, logout, refreshSession, authorizedFetch],
  );

  return (
    <AuthContext.Provider value={value}>
      {notice && !session && <div className="cu-auth-banner cu-auth-banner-info" role="status">{notice}</div>}
      {children}
    </AuthContext.Provider>
  );
}
