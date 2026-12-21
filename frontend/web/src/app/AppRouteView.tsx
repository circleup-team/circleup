import { Button, Card, EmptyState } from '../components/ui/index.ts';
import { RequireAuth } from '../shared/auth/index.ts';
import { findRoute } from './routes.tsx';

export interface AppRouteViewProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function AppRouteView({ currentPath, onNavigate }: AppRouteViewProps) {
  const matched = findRoute(currentPath);

  if (!matched) {
    return (
      <Card title="Page not found">
        <EmptyState
          icon="?"
          title="Route not found"
          description={`No view is registered for "${currentPath}".`}
          action={
            <Button variant="primary" size="sm" onClick={() => onNavigate('/')}>
              Go to Home
            </Button>
          }
        />
      </Card>
    );
  }

  const content = matched.render({ navigate: onNavigate });

  if (matched.requiresAuth) {
    return (
      <RequireAuth
        requireAdmin={Boolean(matched.requiresAdmin)}
        unauthenticatedFallback={
          <Card title="Authentication required">
            <EmptyState
              icon="!"
              title={`Sign in to view ${matched.label}`}
              description="This section requires an active CircleUp session."
              action={
                <Button variant="primary" size="sm" onClick={() => onNavigate('/login')}>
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
