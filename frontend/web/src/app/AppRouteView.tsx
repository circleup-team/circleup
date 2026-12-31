import { BrandLogo, Button, Card, EmptyState } from '../components/ui/index.ts';
import { BRAND_NAME } from '../shared/brand.ts';
import { RequireAuth } from '../shared/auth/index.ts';
import { NotFoundPage } from './NotFoundPage.tsx';
import { useOptionalRouter } from './routerContext.ts';
import { matchRoute } from './routes.tsx';

export interface AppRouteViewProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function AppRouteView({ currentPath, onNavigate }: AppRouteViewProps) {
  const router = useOptionalRouter();
  const matched = matchRoute(currentPath);

  if (!matched) {
    return <NotFoundPage currentPath={currentPath} onNavigate={onNavigate} />;
  }

  const { route, params } = matched;
  const content = route.render({
    navigate: onNavigate,
    back: router?.back ?? ((fallback) => onNavigate(fallback)),
    currentPath,
    params,
  });

  if (route.requiresAuth) {
    return (
      <RequireAuth
        requireAdmin={Boolean(route.requiresAdmin)}
        loadingFallback={
          <div className="cu-loading-screen" role="status" aria-live="polite">
            <BrandLogo size={72} decorative />
            <p>Restoring your {BRAND_NAME} session...</p>
          </div>
        }
        unauthenticatedFallback={
          <Card title="Authentication required">
            <EmptyState
              icon={<BrandLogo size={56} />}
              title={`Sign in to view ${route.label}`}
              description={`This section requires an active ${BRAND_NAME} session.`}
              action={
                <Button variant="primary" size="sm" onClick={() => onNavigate(route.requiresAdmin ? '/admin/login' : '/login')}>
                  Sign in
                </Button>
              }
            />
          </Card>
        }
        forbiddenFallback={
          <Card title="Access denied">
            <EmptyState
              icon="!"
              title="Administrator access required"
              description="Your current account role cannot access this administration route."
              action={
                <Button variant="secondary" size="sm" onClick={() => onNavigate('/')}>
                  Back to Home
                </Button>
              }
            />
          </Card>
        }
      >
        {content}
      </RequireAuth>
    );
  }

  return <>{content}</>;
}
