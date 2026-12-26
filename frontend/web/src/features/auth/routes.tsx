import { useEffect, useState } from 'react';
import { RequireAuth, useAuth } from '../../shared/auth/index.ts';
import { AccountSessionPage } from './AccountSessionPage.tsx';
import { ForgotPasswordPage } from './ForgotPasswordPage.tsx';
import { LoginPage } from './LoginPage.tsx';
import { RegisterPage } from './RegisterPage.tsx';
import { ResetPasswordPage } from './ResetPasswordPage.tsx';
import { AUTH_ROUTES, type AuthRoutePath } from './routeConfig.ts';

export interface AuthFeatureRouterProps {
  /** Initial route path override (defaults to current window pathname when valid, else /login). */
  initialPath?: AuthRoutePath;
  /** Invoked when an authenticated user navigates to the post-login landing path. */
  onAuthenticated?: () => void;
}

function resolveRouteFromLocation(fallback: AuthRoutePath): AuthRoutePath {
  if (typeof window === 'undefined') {
    return fallback;
  }
  const pathname = window.location.pathname;
  return AUTH_ROUTES.find((route) => route.path === pathname)?.path ?? fallback;
}

/**
 * Standalone Auth feature flow switchboard operable before Person A's A-18 router lands,
 * syncing URL paths cleanly with {@code window.history} when running in a browser.
 */
export function AuthFeatureRouter({ initialPath = '/login', onAuthenticated }: AuthFeatureRouterProps) {
  const { isAuthenticated } = useAuth();
  const [route, setRoute] = useState<AuthRoutePath>(() => resolveRouteFromLocation(initialPath));
  const [notice, setNotice] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handlePopState = () => {
      setRoute(resolveRouteFromLocation('/login'));
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  function navigate(nextPath: AuthRoutePath, nextNotice?: string) {
    setNotice(nextNotice);
    setRoute(nextPath);
    if (typeof window !== 'undefined' && window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
  }

  if (route === '/register') {
    return (
      <RegisterPage
        onNavigateLogin={() => navigate('/login')}
        onSuccess={() => {
          onAuthenticated?.();
          navigate('/account');
        }}
      />
    );
  }

  if (route === '/forgot-password') {
    return <ForgotPasswordPage onNavigateLogin={() => navigate('/login')} />;
  }

  if (route === '/reset-password') {
    return <ResetPasswordPage onRequestLink={() => navigate('/forgot-password')} />;
  }

  if (route === '/account' || (route === '/login' && isAuthenticated)) {
    return (
      <RequireAuth
        unauthenticatedFallback={
          <LoginPage
            notice={notice ?? 'Please sign in to access your account.'}
            onNavigateRegister={() => navigate('/register')}
            onForgotPassword={() => navigate('/forgot-password')}
            onSuccess={() => {
              onAuthenticated?.();
              navigate('/account');
            }}
          />
        }
      >
        <AccountSessionPage
          onSignedOut={() => navigate('/login', 'You have signed out cleanly.')}
        />
      </RequireAuth>
    );
  }

  return (
    <LoginPage
      notice={notice}
      onNavigateRegister={() => navigate('/register')}
      onForgotPassword={() => navigate('/forgot-password')}
      onSuccess={() => {
        onAuthenticated?.();
        navigate('/account');
      }}
    />
  );
}
