import { AppRouteView } from './app/AppRouteView.tsx';
import { RouterProvider } from './app/router.tsx';
import { useRouter } from './app/routerContext.ts';
import { findRoute, NAV_ITEMS } from './app/routes.tsx';
import { AppLayout } from './components/layout/index.ts';
import { AuthProvider } from './shared/auth/index.ts';

function WebShell() {
  const { currentPath, navigate } = useRouter();
  const activeRoute = findRoute(currentPath);

  return (
    <AppLayout
      pageTitle={activeRoute?.label ?? 'Not found'}
      currentPath={currentPath}
      navItems={NAV_ITEMS}
      onNavigate={navigate}
    >
      <AppRouteView currentPath={currentPath} onNavigate={navigate} />
    </AppLayout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <RouterProvider>
        <WebShell />
      </RouterProvider>
    </AuthProvider>
  );
}

export default App;
