import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AuthContext, type AuthContextValue } from './authContext.ts';
import { defaultAuthClient, type AuthClient } from './authClient.ts';
import { isAccessTokenExpiring } from './tokenStorage.ts';
import type { AuthSession, LoginRequest, LogoutResponse, RegisterRequest } from './types.ts';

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
  const [session, setSession] = useState<AuthSession | null>(() => {
    if (initialSession !== undefined) {
      client.setSession(initialSession);
      return initialSession;
    }
    return client.getSession();
  });

  const [isInitializing, setIsInitializing] = useState<boolean>(() => {
    const seed = initialSession !== undefined ? initialSession : client.getSession();
    return Boolean(seed && isAccessTokenExpiring(seed, 30));
  });

  useEffect(() => {
    const existing = client.getSession();
    if (!existing || !isAccessTokenExpiring(existing, 30)) {
      return;
    }

    let cancelled = false;
    client
      .refresh()
      .then((rotated) => {
        if (!cancelled) {
          setSession(rotated);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSession(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsInitializing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [client]);

  const login = useCallback(
    async (request: LoginRequest): Promise<AuthSession> => {
      const next = await client.login(request);
      setSession(next);
      return next;
    },
    [client],
  );

  const register = useCallback(
    async (request: RegisterRequest): Promise<AuthSession> => {
      const next = await client.register(request);
      setSession(next);
      return next;
    },
    [client],
  );

  const logout = useCallback(async (): Promise<LogoutResponse | null> => {
    try {
      return await client.logout();
    } finally {
      setSession(null);
    }
  }, [client]);

  const refreshSession = useCallback(async (): Promise<AuthSession> => {
    try {
      const rotated = await client.refresh();
      setSession(rotated);
      return rotated;
    } catch (err) {
      setSession(client.getSession());
      throw err;
    }
  }, [client]);

  const authorizedFetch = useCallback(
    async (pathOrUrl: string, init?: RequestInit): Promise<Response> => {
      try {
        const res = await client.authorizedFetch(pathOrUrl, init);
        setSession(client.getSession());
        return res;
      } catch (err) {
        setSession(client.getSession());
        throw err;
      }
    },
    [client],
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      accessToken: session?.accessToken ?? null,
      isAuthenticated: Boolean(session?.accessToken && session.user && session.user.status === 'ACTIVE'),
      isAdmin: Boolean(session?.user && session.user.role === 'ADMIN' && session.user.status === 'ACTIVE'),
      isInitializing,
      apiBaseUrl: client.apiBaseUrl,
      login,
      register,
      logout,
      refreshSession,
      authorizedFetch,
    }),
    [session, isInitializing, client.apiBaseUrl, login, register, logout, refreshSession, authorizedFetch],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
