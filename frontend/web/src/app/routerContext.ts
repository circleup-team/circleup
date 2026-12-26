import { createContext, useContext } from 'react';

export interface NavigateOptions {
  replace?: boolean;
}

export interface RouterContextValue {
  currentPath: string;
  navigate: (to: string, options?: NavigateOptions) => void;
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
