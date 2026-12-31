import { AppRouteView } from './app/AppRouteView.tsx';
import { SessionExpiredDialog } from './app/SessionExpiredDialog.tsx';
import { RouterProvider } from './app/router.tsx';
import { useRouter } from './app/routerContext.ts';
import { isWorkspaceFillRoute, matchRoute, NAV_ITEMS } from './app/routes.tsx';
import { AppLayout } from './components/layout/index.ts';
import { ToastProvider } from './components/ui/index.ts';
import { CallsProvider } from './features/calls/index.ts';
import { OnlineConnection } from './features/chat/index.ts';
import { EventNotices } from './features/events/index.ts';
import { FriendsProvider } from './features/friends/index.ts';
import { GroupSidebar } from './features/groups/index.ts';
import { NotificationBell, NotificationsProvider } from './features/notifications/index.ts';
import { AuthProvider, useAuth } from './shared/auth/index.ts';

function WebShell() {
  const { currentPath, navigate, back } = useRouter();
  const { isAuthenticated } = useAuth();
  const matched = matchRoute(currentPath);

  const page = <AppRouteView currentPath={currentPath} onNavigate={navigate} />;

  return (
    <NotificationsProvider>
      <FriendsProvider>
        <CallsProvider onNavigate={navigate} currentPath={currentPath}>
          {isAuthenticated && (matched?.route.id === 'welcome' || matched?.route.id === 'tour') ? (
            page
          ) : (
            <AppLayout
              pageTitle={matched?.route.label ?? 'Page not found'}
              currentPath={currentPath}
              onNavigate={navigate}
              onBack={back}
              fill={isWorkspaceFillRoute(matched?.route.id)}
              sidebar={
                isAuthenticated ? (
                  <GroupSidebar
                    currentPath={currentPath}
                    navItems={NAV_ITEMS}
                    onNavigate={navigate}
                    actions={<NotificationBell onNavigate={navigate} />}
                  />
                ) : null
              }
            >
              {page}
            </AppLayout>
          )}
          <OnlineConnection />
          <EventNotices onNavigate={navigate} />
          <SessionExpiredDialog />
        </CallsProvider>
      </FriendsProvider>
    </NotificationsProvider>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RouterProvider>
          <WebShell />
        </RouterProvider>
      </AuthProvider>
    </ToastProvider>
  );
}

export default App;