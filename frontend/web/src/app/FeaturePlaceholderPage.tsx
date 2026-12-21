import { useAuth } from '../shared/auth/index.ts';
import { Badge, Button, Card, EmptyState } from '../components/ui/index.ts';
import './shell.css';

export interface HomePageProps {
  onNavigate: (path: string) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const { isAuthenticated, isAdmin, user } = useAuth();

  return (
    <div className="cu-page-stack">
      <Card
        title="Welcome to CircleUp"
        subtitle="Unified web shell for groups, calls, events, and administration."
        actions={
          <Badge tone={isAuthenticated ? 'success' : 'neutral'}>
            {isAuthenticated ? 'Signed in' : 'Guest'}
          </Badge>
        }
      >
        <p className="cu-feature-desc">
          {isAuthenticated && user
            ? `Active session for ${user.role} in region ${user.region}${user.orgId ? ` (org ${user.orgId})` : ''}. Choose a workspace module below or from the sidebar.`
            : 'Sign in or create an account to access protected workspace features, or browse available modules from the navigation bar.'}
        </p>
        {!isAuthenticated && (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <Button variant="primary" onClick={() => onNavigate('/login')}>
              Sign in
            </Button>
            <Button variant="secondary" onClick={() => onNavigate('/register')}>
              Create account
            </Button>
          </div>
        )}
      </Card>

      <div className="cu-page-grid">
        <Card
          title="Groups"
          subtitle="FR-GRP-01 · FR-GRP-02"
          actions={<Badge tone="accent">Module</Badge>}
        >
          <p className="cu-feature-desc">
            Create circles, manage memberships, and handle invitations.
          </p>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/groups')}>
            Open Groups
          </Button>
        </Card>

        <Card
          title="Calls"
          subtitle="LiveKit Rooms"
          actions={<Badge tone="accent">Module</Badge>}
        >
          <p className="cu-feature-desc">
            Join audio and video calls with group members.
          </p>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/calls')}>
            Open Calls
          </Button>
        </Card>

        <Card
          title="Events"
          subtitle="Schedules & RSVPs"
          actions={<Badge tone="accent">Module</Badge>}
        >
          <p className="cu-feature-desc">
            Coordinate upcoming group events and reminders.
          </p>
          <Button variant="secondary" size="sm" onClick={() => onNavigate('/events')}>
            Open Events
          </Button>
        </Card>

        {isAdmin && (
          <Card
            title="Admin"
            subtitle="Rules & Governance"
            actions={<Badge tone="warning">Admin</Badge>}
          >
            <p className="cu-feature-desc">
              Manage GLOBAL, REGION, and ORG platform rules.
            </p>
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/admin')}>
              Open Admin
            </Button>
          </Card>
        )}
      </div>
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
