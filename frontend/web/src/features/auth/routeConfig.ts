export type AuthRoutePath = '/login' | '/register' | '/account';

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
  { path: '/account', requiresAuth: true, label: 'Account session' },
];

