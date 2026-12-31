import { createContext, useContext } from 'react';

export interface NavigateOptions {
  replace?: boolean;
}

export interface BackOptions {
  /** Only use browser history when `state.from` matches this path or predicate; otherwise replace with fallback. */
  onlyIfFrom?: string | ((from: string) => boolean);
}

/** Returns true only when browser history can safely pop to the expected previous page. */
export function shouldPopHistory(from: unknown, onlyIfFrom?: BackOptions['onlyIfFrom']): boolean {
  if (typeof from !== 'string' || !from) {
    return false;
  }
  if (!onlyIfFrom) {
    return true;
  }
  return typeof onlyIfFrom === 'function' ? onlyIfFrom(from) : from === onlyIfFrom;
}

export interface RouterContextValue {
  currentPath: string;
  navigate: (to: string, options?: NavigateOptions) => void;
  /** Goes to the page this one was opened from, or to {@code fallback} if it was opened directly. */
  back: (fallback: string, options?: BackOptions) => void;
}

export const RouterContext = createContext<RouterContextValue | null>(null);

export function useRouter(): RouterContextValue {
  const ctx = useContext(RouterContext);
  if (!ctx) {
    throw new Error('useRouter must be used within a RouterProvider');
  }
  return ctx;
}

export function useOptionalRouter(): RouterContextValue | null {
  return useContext(RouterContext);
}
