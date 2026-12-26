import { createContext, useContext } from 'react';

export interface NavigateOptions {
  replace?: boolean;
}

export interface RouterContextValue {
  currentPath: string;
  navigate: (to: string, options?: NavigateOptions) => void;
  /** Goes to the page this one was opened from, or to {@code fallback} if it was opened directly. */
  back: (fallback: string) => void;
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
