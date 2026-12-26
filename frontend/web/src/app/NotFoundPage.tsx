import { Badge, BrandLogo, Button, Card, EmptyState } from '../components/ui/index.ts';
import './shell.css';
import { BRAND_NAME } from '../shared/brand.ts';

export interface NotFoundPageProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

export function NotFoundPage({ currentPath, onNavigate }: NotFoundPageProps) {
  return (
    <Card
      title="Page not found"
      subtitle={`The requested route does not match any registered ${BRAND_NAME} view.`}
      actions={<Badge tone="warning">404</Badge>}
    >
      <EmptyState
        icon={<BrandLogo size={56} />}
        title="Route not found"
        description={`No module is registered for "${currentPath}". Choose a section below to continue.`}
        action={
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <Button variant="primary" size="sm" onClick={() => onNavigate('/')}>
              Go to Home
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/groups')}>
              Open Groups
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/account')}>
              Account
            </Button>
          </div>
        }
      />
    </Card>
  );
}
