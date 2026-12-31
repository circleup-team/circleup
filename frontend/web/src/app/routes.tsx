import type { ReactNode } from 'react';
import type { NavItem, NavSection } from '../components/layout/index.ts';
import {
  AUTH_ROUTES,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
} from '../features/auth/index.ts';
import { AdminPortalPage } from '../features/admin/index.ts';
import { BlockedUsersPage } from '../features/blocks/index.ts';
import { CallPage, CallsHomePage } from '../features/calls/index.ts';
import { DirectChatPage } from '../features/chat/index.ts';
import { ContactsPage, ExploreFriendsPage } from '../features/contacts/index.ts';
import { AppTour } from '../features/tour/index.ts';
import { FriendsPage, OnboardingPage, pathAfterSignIn } from '../features/friends/index.ts';
import { EventPage, EventsHomePage } from '../features/events/index.ts';
import { GroupHomePage, GroupsListPage, InviteAcceptPage } from '../features/groups/index.ts';
import { groupTabPath } from '../features/groups/groupTabs.ts';
import { GroupMediaPage, GroupPhotosPage, GroupVideosPage } from '../features/media/index.ts';
import { NotificationsPage } from '../features/notifications/index.ts';
import { SETTINGS_SECTIONS, SettingsPage } from '../features/settings/index.ts';
import { HomePage } from './FeaturePlaceholderPage.tsx';
import type { BackOptions, NavigateOptions } from './routerContext.ts';

export type FeatureModuleId = 'groups' | 'calls' | 'events' | 'admin';

export interface RouteRenderContext {
  navigate: (path: string, options?: NavigateOptions) => void;
  back?: (fallback: string, options?: BackOptions) => void;
  currentPath: string;
  params: Record<string, string>;
}

/** Group and direct-chat workspace pages render their own header instead of AppLayout's outer bar. */
export function isWorkspaceFillRoute(routeId: string | undefined): boolean {
  return Boolean(routeId && (routeId.startsWith('groups-') || routeId.startsWith('chats-')));
}

export interface AppRouteDefinition {
  id: string;
  path: string;
  label: string;
  section: NavSection;
  showInNav: boolean;
  requiresAuth: boolean;
  requiresAdmin?: boolean;
  matchPrefix?: boolean;
  render: (ctx: RouteRenderContext) => ReactNode;
}

export interface RouteMatch {
  route: AppRouteDefinition;
  params: Record<string, string>;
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
          onForgotPassword={() => navigate('/forgot-password')}
          onSuccess={(session) => navigate(pathAfterSignIn(session.user.id))}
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
          onSuccess={(session) => navigate(pathAfterSignIn(session.user.id))}
        />
      ),
    };
  }
  if (route.path === '/forgot-password' || route.path === '/reset-password') {
    const forgot = route.path === '/forgot-password';
    return {
      id: forgot ? 'auth-forgot-password' : 'auth-reset-password',
      path: route.path,
      label: route.label,
      section: 'account',
      showInNav: false,
      requiresAuth: route.requiresAuth,
      render: ({ navigate }) => forgot
        ? <ForgotPasswordPage onNavigateLogin={() => navigate('/login')} />
        : <ResetPasswordPage onRequestLink={() => navigate('/forgot-password')} />,
    };
  }
  return {
    id: 'auth-account',
    path: route.path,
    label: 'Settings',
    section: 'account',
    showInNav: true,
    requiresAuth: route.requiresAuth,
    render: ({ navigate }) => <SettingsPage onNavigate={navigate} />,
  };
});

/**
 * Modular feature route slots. Each domain team (groups, calls, events, admin) plugs in by
 * replacing or extending its entry here without modifying the layout shell or router core.
 */
export const FEATURE_MODULE_ROUTES: Record<FeatureModuleId, readonly AppRouteDefinition[]> = {
  groups: [
    {
      id: 'groups',
      path: '/groups',
      label: 'Groups',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => (
        <GroupsListPage
          onNavigate={navigate}
          onOpenGroup={(groupId) => navigate(groupTabPath(groupId, 'chat'))}
          onOpenInvites={() => navigate('/invites')}
        />
      ),
    },
    {
      id: 'explore-friends',
      path: '/explore',
      label: 'Explore friends',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => (
        <ExploreFriendsPage
          onNavigate={navigate}
          onOpenGroup={(groupId) => navigate(groupTabPath(groupId, 'chat'))}
          onOpenInvites={() => navigate('/invites')}
        />
      ),
    },
    ...([['friends', '/friends', 'friends'], ['friends-requests', '/friends/requests', 'pending']] as const).map(
      ([id, path, tab]): AppRouteDefinition => ({
        id,
        path,
        label: 'Friends',
        section: 'workspace',
        showInNav: id === 'friends',
        requiresAuth: true,
        render: ({ navigate }) => <FriendsPage tab={tab} onNavigate={navigate} />,
      }),
    ),
    {
      id: 'welcome',
      path: '/welcome',
      label: 'Welcome',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ navigate }) => <OnboardingPage onNavigate={navigate} />,
    },
    {
      id: 'tour',
      path: '/tour',
      label: 'Tour',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ navigate, back }) => <AppTour onDone={() => (back ?? navigate)('/')} />,
    },
    {
      id: 'contacts',
      path: '/contacts',
      label: 'Contacts',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => <ContactsPage onNavigate={navigate} />,
    },
    ...(['overview', 'chat', 'info', 'events', 'expenses', 'payments', 'map', 'invites', 'settings', 'permissions'] as const).map(
      (tab): AppRouteDefinition => ({
        id: tab === 'overview' ? 'groups-detail' : `groups-detail-${tab}`,
        path: tab === 'overview' ? '/groups/:groupId' : `/groups/:groupId/${tab}`,
        label: tab === 'chat' ? 'Group Chat' : 'Group',
        section: 'workspace',
        showInNav: false,
        requiresAuth: true,
        render: ({ params, navigate }) => (
          <GroupHomePage
            key={params.groupId ?? ''}
            groupId={params.groupId ?? ''}
            tab={tab}
            onBackToGroups={() => navigate('/groups')}
            onOpenEvent={(eventId) => navigate(`/events/${encodeURIComponent(eventId)}`)}
            onTabChange={(next) => navigate(groupTabPath(params.groupId ?? '', next))}
            onOpenPhotos={() => navigate(`/groups/${encodeURIComponent(params.groupId ?? '')}/media`)}
            onOpenVideos={() => navigate(`/groups/${encodeURIComponent(params.groupId ?? '')}/videos`)}
            onOpenFolders={() => navigate(`/groups/${encodeURIComponent(params.groupId ?? '')}/folders`)}
          />
        ),
      }),
    ),
    {
      id: 'chats-direct',
      path: '/chats/:conversationId',
      label: 'Direct Chat',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ params, navigate }) => (
        <DirectChatPage
          key={params.conversationId ?? ''}
          conversationId={params.conversationId ?? ''}
          onBackToGroups={() => navigate('/groups')}
          onNavigate={navigate}
        />
      ),
    },
    ...(['info', 'expenses', 'payments', 'events', 'map'] as const).map((view): AppRouteDefinition => ({
      id: `chats-direct-${view}`,
      path: `/chats/:conversationId/${view}`,
      label: 'Direct Chat',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ params, navigate }) => (
        <DirectChatPage
          key={params.conversationId ?? ''}
          conversationId={params.conversationId ?? ''}
          view={view}
          onBackToGroups={() => navigate('/groups')}
          onNavigate={navigate}
        />
      ),
    })),
    ...(
      [
        ['media', 'Photos', GroupPhotosPage],
        ['videos', 'Videos', GroupVideosPage],
        ['folders', 'Folders', GroupMediaPage],
      ] as const
    ).flatMap(([segment, label, Page]) =>
      (['groups', 'chats'] as const).map((kind): AppRouteDefinition => ({
        id: `${kind}-${segment}`,
        path: `/${kind}/:id/${segment}`,
        label,
        section: 'workspace',
        showInNav: false,
        requiresAuth: true,
        render: ({ params, navigate, back }) => {
          const infoPath = `/${kind}/${encodeURIComponent(params.id ?? '')}/info`;
          return (
            <Page
              key={params.id ?? ''}
              groupId={params.id ?? ''}
              onBack={() => (back ? back(infoPath, { onlyIfFrom: infoPath }) : navigate(infoPath, { replace: true }))}
            />
          );
        },
      }))
    ),
    {
      id: 'invites-entry',
      path: '/invites',
      label: 'Invites',
      section: 'workspace',
      showInNav: true,
      requiresAuth: false,
      render: ({ navigate }) => <InviteAcceptPage key="entry" onNavigate={navigate} />,
    },
    {
      id: 'invites-accept',
      path: '/invites/:token',
      label: 'Group Invite',
      section: 'workspace',
      showInNav: false,
      requiresAuth: false,
      render: ({ params, navigate }) => (
        <InviteAcceptPage
          key={params.token ?? 'entry'}
          initialToken={params.token ?? ''}
          onNavigate={navigate}
        />
      ),
    },
  ],
  calls: [
    {
      id: 'calls',
      path: '/calls',
      label: 'Calls',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => <CallsHomePage onNavigate={navigate} />,
    },
    {
      id: 'calls-detail',
      path: '/calls/:callId',
      label: 'Call',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ params, navigate }) => (
        <CallPage key={params.callId ?? ''} callId={params.callId ?? ''} onNavigate={navigate} />
      ),
    },
  ],
  events: [
    {
      id: 'events',
      path: '/events',
      label: 'Events',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => <EventsHomePage onNavigate={navigate} />,
    },
    {
      id: 'events-detail',
      path: '/events/:eventId',
      label: 'Event',
      section: 'workspace',
      showInNav: false,
      requiresAuth: true,
      render: ({ params, navigate }) => (
        <EventPage key={params.eventId ?? ''} eventId={params.eventId ?? ''} onNavigate={navigate} />
      ),
    },
  ],
  admin: [
    {
      id: 'admin-login',
      path: '/admin/login',
      label: 'Admin sign in',
      section: 'admin',
      showInNav: false,
      requiresAuth: false,
      render: ({ navigate }) => <LoginPage admin onSuccess={() => navigate('/admin')} />,
    },
    {
      id: 'admin',
      path: '/admin',
      label: 'Admin',
      section: 'admin',
      showInNav: true,
      requiresAuth: true,
      requiresAdmin: true,
      matchPrefix: true,
      render: ({ currentPath, navigate }) => (
        <AdminPortalPage currentPath={currentPath} onNavigate={navigate} />
      ),
    },
  ],
};

const settingsRoutes: readonly AppRouteDefinition[] = [
  { path: '/settings', label: 'Settings', id: undefined },
  ...SETTINGS_SECTIONS.map(({ id, label }) => ({ path: `/settings/${id}`, label, id })),
].map(({ path, label, id }) => ({
  id: id ? `settings-${id}` : 'settings',
  path,
  label,
  section: 'account',
  showInNav: false,
  requiresAuth: true,
  render: ({ navigate }) => <SettingsPage key={path} section={id} onNavigate={navigate} />,
}));

/**
 * Builds the flattened route table from core shell routes, feature modules, and auth routes.
 */
export function buildAppRoutes(
  overrides: Partial<Record<FeatureModuleId, readonly AppRouteDefinition[]>> = {}
): readonly AppRouteDefinition[] {
  const modules: Record<FeatureModuleId, readonly AppRouteDefinition[]> = {
    ...FEATURE_MODULE_ROUTES,
    ...overrides,
  };

  return [
    {
      id: 'home',
      path: '/',
      label: 'Home',
      section: 'workspace',
      showInNav: true,
      requiresAuth: false,
      render: ({ navigate }) => <HomePage onNavigate={navigate} />,
    },
    ...modules.groups,
    {
      id: 'notifications',
      path: '/notifications',
      label: 'Notifications',
      section: 'workspace',
      showInNav: true,
      requiresAuth: true,
      render: ({ navigate }) => <NotificationsPage onNavigate={navigate} />,
    },
    {
      id: 'blocked-users',
      path: '/blocked-users',
      label: 'Blocked users',
      section: 'account',
      showInNav: false,
      requiresAuth: true,
      render: ({ navigate }) => <BlockedUsersPage onNavigate={navigate} />,
    },
    ...modules.calls,
    ...modules.events,
    ...modules.admin,
    ...settingsRoutes,
    ...authRoutes,
  ];
}

export const APP_ROUTES: readonly AppRouteDefinition[] = buildAppRoutes();

export const NAV_ITEMS: readonly NavItem[] = APP_ROUTES.filter((route) => route.showInNav).map(
  (route) => ({
    id: route.id,
    path: route.path,
    label: route.label,
    section: route.section,
    requiresAdmin: route.requiresAdmin,
  })
);

function matchRoutePattern(
  route: AppRouteDefinition,
  actualPath: string
): Record<string, string> | null {
  if (route.path === actualPath) {
    return {};
  }

  const patternSegments = route.path.split('/').filter(Boolean);
  const actualSegments = actualPath.split('/').filter(Boolean);

  if (route.path.endsWith('/*')) {
    const baseSegments = patternSegments.slice(0, -1);
    if (actualSegments.length < baseSegments.length) {
      return null;
    }
    const matchesBase = baseSegments.every(
      (segment, idx) => segment === actualSegments[idx]
    );
    return matchesBase ? {} : null;
  }

  if (patternSegments.length === actualSegments.length) {
    const params: Record<string, string> = {};
    for (let i = 0; i < patternSegments.length; i += 1) {
      const expected = patternSegments[i]!;
      const actual = actualSegments[i]!;
      if (expected.startsWith(':') && expected.length > 1) {
        params[expected.slice(1)] = decodeURIComponent(actual);
      } else if (expected !== actual) {
        return null;
      }
    }
    return params;
  }

  if (route.matchPrefix && route.path !== '/' && actualPath.startsWith(`${route.path}/`)) {
    return {};
  }

  return null;
}

export function matchRoute(
  path: string,
  routes: readonly AppRouteDefinition[] = APP_ROUTES
): RouteMatch | undefined {
  const exact = routes.find((route) => route.path === path);
  if (exact) {
    return { route: exact, params: {} };
  }

  for (const route of routes) {
    if (!route.matchPrefix && !route.path.includes(':')) {
      continue;
    }
    const params = matchRoutePattern(route, path);
    if (params !== null) {
      return { route, params };
    }
  }
  return undefined;
}
