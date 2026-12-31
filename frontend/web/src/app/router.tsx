import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  RouterContext,
  shouldPopHistory,
  type BackOptions,
  type NavigateOptions,
  type RouterContextValue,
} from './routerContext.ts';

function normalizePath(path: string): string {
  if (!path) {
    return '/';
  }
  const clean = path.split('?')[0]?.split('#')[0] ?? '/';
  if (clean.length > 1 && clean.endsWith('/')) {
    return clean.slice(0, -1);
  }
  return clean.startsWith('/') ? clean : `/${clean}`;
}

function readWindowPath(): string {
  if (typeof window === 'undefined') {
    return '/';
  }
  return normalizePath(window.location.pathname);
}

/** Going back never leads to a page for signing in. */
export const SIGN_IN_PATH = /^\/(login|register|forgot-password|reset-password|admin\/login)(\/|$)/;

export interface RouterProviderProps {
  initialPath?: string;
  children: ReactNode;
}

export function RouterProvider({ initialPath, children }: RouterProviderProps) {
  const [currentPath, setCurrentPath] = useState<string>(() =>
    initialPath ? normalizePath(initialPath) : readWindowPath()
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handlePopState = () => {
      setCurrentPath(readWindowPath());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const navigate = useCallback((to: string, options?: NavigateOptions) => {
    const nextPath = normalizePath(to);
    setCurrentPath(nextPath);
    if (typeof window !== 'undefined' && normalizePath(window.location.pathname) !== nextPath) {
      if (options?.replace) {
        window.history.replaceState(window.history.state, '', nextPath);
      } else {
        const from = readWindowPath();
        window.history.pushState(SIGN_IN_PATH.test(from) ? {} : { from }, '', nextPath);
      }
    }
  }, []);

  const back = useCallback(
    (fallback: string, options?: BackOptions) => {
      const from = typeof window !== 'undefined' ? (window.history.state as { from?: unknown } | null)?.from : undefined;
      if (shouldPopHistory(from, options?.onlyIfFrom)) window.history.back();
      else navigate(fallback, { replace: true });
    },
    [navigate]
  );

  const value = useMemo<RouterContextValue>(
    () => ({ currentPath, navigate, back }),
    [currentPath, navigate, back]
  );

  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}
