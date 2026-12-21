import type { ReactNode } from 'react';
import type { NavItem, NavSection } from '../components/layout/index.ts';
import {
  AccountSessionPage,
  AUTH_ROUTES,
  LoginPage,
  RegisterPage,
} from '../features/auth/index.ts';
import { FeaturePlaceholderPage, HomePage } from './FeaturePlaceholderPage.tsx';

export interface RouteRenderContext {
  navigate: (path: string) => void;
}

export interface AppRouteDefinition {
  id: string;
  path: string;
  label: string;
  section: NavSection;
  showInNav: boolean;
  requiresAuth: boolean;
  requiresAdmin?: boolean;
  render: (ctx: RouteRenderContext) => ReactNode;
}

const authRoutes: readonly AppRouteDefinition[] = AUTH_ROUTES.map((route) => {
  if (route.path === '/login') {
    return {
      id: 'auth-login',
      path: route.path,
      label: route.label,
      section: 'account',
      showInNav: false,
      requiresAuth: route.requiresAuth,
      render: ({ navigate }) => (
        <LoginPage
          onNavigateRegister={() => navigate('/register')}
          onSuccess={() => navigate('/account')}
        />
      ),
    };
  }
  if (route.path === '/register') {
    return {
      id: 'auth-register',
      path: route.path,
      label: route.label,
      section: 'account',
      showInNav: false,
      requiresAuth: route.requiresAuth,
      render: ({ navigate }) => (
        <RegisterPage
          onNavigateLogin={() => navigate('/login')}
          onSuccess={() => navigate('/account')}
        />
      ),
    };
  }
  return {
    id: 'auth-account',
    path: route.path,
    label: route.label,
    section: 'account',
    showInNav: true,
    requiresAuth: route.requiresAuth,
    render: ({ navigate }) => (
      <AccountSessionPage onSignedOut={() => navigate('/login')} />
    ),
  };
});

/**
 * Declarative feature route registry. New feature modules (groups, calls, events, admin)
 * plug in by replacing the corresponding {@code render} implementation below.
 */
export const APP_ROUTES: readonly AppRouteDefinition[] = [
  {
    id: 'home',
    path: '/',
    label: 'Home',
    section: 'workspace',
    showInNav: true,
    requiresAuth: false,
    render: ({ navigate }) => <HomePage onNavigate={navigate} />,
  },
  {
    id: 'groups',
    path: '/groups',
    label: 'Groups',
    section: 'workspace',
    showInNav: true,
    requiresAuth: true,
    render: ({ navigate }) => (
      <FeaturePlaceholderPage
        title="Groups"
        badgeText="Feature Slot"
        description="Registered route for the Groups module (/groups). Feature views plug into APP_ROUTES without modifying the shell."
        onBackHome={() => navigate('/')}
      />
    ),
  },
  {
    id: 'calls',
    path: '/calls',
    label: 'Calls',
    section: 'workspace',
    showInNav: true,
    requiresAuth: true,
    render: ({ navigate }) => (
      <FeaturePlaceholderPage
        title="Calls"
        badgeText="Feature Slot"
        description="Registered route for the Calls module (/calls). Feature views plug into APP_ROUTES without modifying the shell."
        onBackHome={() => navigate('/')}
      />
    ),
  },
  {
    id: 'events',
    path: '/events',
    label: 'Events',
    section: 'workspace',
    showInNav: true,
    requiresAuth: true,
    render: ({ navigate }) => (
      <FeaturePlaceholderPage
        title="Events"
        badgeText="Feature Slot"
        description="Registered route for the Events module (/events). Feature views plug into APP_ROUTES without modifying the shell."
        onBackHome={() => navigate('/')}
      />
    ),
  },
  {
    id: 'admin',
    path: '/admin',
    label: 'Admin',
    section: 'admin',
    showInNav: true,
    requiresAuth: true,
    requiresAdmin: true,
    render: ({ navigate }) => (
      <FeaturePlaceholderPage
        title="Admin"
        badgeText="Admin Slot"
        description="Registered route for the Admin module (/admin). Role-protected rules and moderation views plug into APP_ROUTES."
        onBackHome={() => navigate('/')}
      />
    ),
  },
  ...authRoutes,
];

export const NAV_ITEMS: readonly NavItem[] = APP_ROUTES.filter((route) => route.showInNav).map(
  (route) => ({
    id: route.id,
    path: route.path,
    label: route.label,
    section: route.section,
    requiresAdmin: route.requiresAdmin,
  })
);

export function findRoute(path: string): AppRouteDefinition | undefined {
  return APP_ROUTES.find((route) => route.path === path);
}
