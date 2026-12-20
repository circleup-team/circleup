import { useContext } from 'react';
import { AuthContext, type AuthContextValue } from './authContext.ts';

/**
 * Returns the current {@link AuthContextValue} and throws if invoked outside {@code <AuthProvider>}.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an <AuthProvider>.');
  }
  return ctx;
}
