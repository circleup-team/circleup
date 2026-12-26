import { isFlagOn } from '../../shared/flags/index.ts';

export type AuthRoutePath = '/login' | '/register' | '/forgot-password' | '/reset-password' | '/account';

export interface AuthRouteDefinition {
  path: AuthRoutePath;
  requiresAuth: boolean;
  label: string;
}

/**
 * Route descriptors ready for registration inside Person A's A-18 {@code App.tsx} router.
 */
export const AUTH_ROUTES: readonly AuthRouteDefinition[] = [
  { path: '/login', requiresAuth: false, label: 'Sign in' },
  { path: '/register', requiresAuth: false, label: 'Create account' },
  ...(isFlagOn('FEATURE_PASSWORD_RESET')
    ? [
        { path: '/forgot-password', requiresAuth: false, label: 'Forgot password' } as const,
        { path: '/reset-password', requiresAuth: false, label: 'Reset password' } as const,
      ]
    : []),
  { path: '/account', requiresAuth: true, label: 'Account session' },
];

