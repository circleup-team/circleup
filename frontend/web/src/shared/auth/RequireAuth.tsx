import { useEffect, type ReactNode } from 'react';
import { useAuth } from './useAuth.ts';
import { BRAND_NAME } from '../brand.ts';

export interface RequireAuthProps {
  children: ReactNode;
  /** Require {@code role === 'ADMIN'} in addition to valid authentication. */
  requireAdmin?: boolean;
  /** Optional custom loading element while initial silent token refresh is running. */
  loadingFallback?: ReactNode;
  /** Rendered when unauthenticated; defaults to a safe sign-in prompt if no redirect handles it. */
  unauthenticatedFallback?: ReactNode;
  /** Rendered when authenticated as USER on an admin-only route. */
  forbiddenFallback?: ReactNode;
  /** Redirect callback invoked when unauthenticated (e.g. router navigate('/login')). */
  onUnauthenticated?: () => void;
}

/**
 * Route guard protecting authenticated and admin routes in the CircleUp web app.
 * Integrates cleanly with Person A's A-18 router via {@code unauthenticatedFallback} or {@code onUnauthenticated}.
 */
export function RequireAuth({
  children,
  requireAdmin = false,
  loadingFallback,
  unauthenticatedFallback,
  forbiddenFallback,
  onUnauthenticated,
}: RequireAuthProps) {
  const { isAuthenticated, isAdmin, isInitializing, rememberDestination } = useAuth();

  useEffect(() => {
    if (!isInitializing && !isAuthenticated) {
      rememberDestination(typeof window === 'undefined' ? '' : window.location.pathname);
      onUnauthenticated?.();
    }
  }, [isInitializing, isAuthenticated, onUnauthenticated, rememberDestination]);

  if (isInitializing) {
    return (
      <>
        {loadingFallback ?? (
          <div className="cu-auth-guard" role="status" aria-live="polite">
            Restoring your {BRAND_NAME} session...
          </div>
        )}
      </>
    );
  }

  if (!isAuthenticated) {
    return (
      <>
        {unauthenticatedFallback ?? (
          <div className="cu-auth-guard" role="alert">
            Please sign in to access this page.
          </div>
        )}
      </>
    );
  }

  if (requireAdmin && !isAdmin) {
    return (
      <>
        {forbiddenFallback ?? (
          <div className="cu-auth-guard cu-auth-guard-forbidden" role="alert">
            Administrator access is required for this area.
          </div>
        )}
      </>
    );
  }

  return <>{children}</>;
}

