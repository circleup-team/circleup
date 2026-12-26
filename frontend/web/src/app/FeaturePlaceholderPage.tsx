import { useAuth } from '../shared/auth/index.ts';
import { Badge, BrandLogo, Button, Card, EmptyState } from '../components/ui/index.ts';
import { BRAND_NAME } from '../shared/brand.ts';
import { GroupsListPage } from '../features/groups/index.ts';
import './shell.css';

export interface HomePageProps {
  onNavigate: (path: string) => void;
}

/** A welcome page for guests; signed in, the group list with nothing open. */
export function HomePage({ onNavigate }: HomePageProps) {
  const { isAuthenticated } = useAuth();

  if (isAuthenticated) {
    return (
      <GroupsListPage
        autoOpenNewest
        onNavigate={onNavigate}
        onOpenGroup={(groupId) => onNavigate(`/groups/${encodeURIComponent(groupId)}/chat`)}
        onOpenInvites={() => onNavigate('/invites')}
      />
    );
  }

  return (
    <div className="cu-welcome">
      <BrandLogo size={112} decorative />
      <h1>{BRAND_NAME}</h1>
      <p>Chat, calls, events, photos, live location and shared expenses for your groups, in one place.</p>
      <Button size="lg" fullWidth onClick={() => onNavigate('/register')}>
        Create account
      </Button>
      <Button size="lg" variant="ghost" fullWidth onClick={() => onNavigate('/login')}>
        Sign in
      </Button>
    </div>
  );
}

export interface FeaturePlaceholderPageProps {
  title: string;
  badgeText: string;
  description: string;
  onBackHome: () => void;
}

export function FeaturePlaceholderPage({
  title,
  badgeText,
  description,
  onBackHome,
}: FeaturePlaceholderPageProps) {
  return (
    <Card
      title={title}
      actions={<Badge tone="accent">{badgeText}</Badge>}
    >
      <EmptyState
        icon={title.slice(0, 1).toUpperCase()}
        title={`${title} workspace ready`}
        description={description}
        action={
          <Button variant="secondary" size="sm" onClick={onBackHome}>
            Back to Home
          </Button>
        }
      />
    </Card>
  );
}
