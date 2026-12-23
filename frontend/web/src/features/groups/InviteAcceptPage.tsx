import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Spinner,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createGroupsClient } from './groupsClient.ts';
import type { InvitePreviewDto } from './types.ts';
import { extractInviteToken, formatApiErrorMessage } from './validation.ts';
import './groups.css';

export interface InviteAcceptPageProps {
  initialToken?: string;
  onNavigate: (path: string) => void;
}

export function InviteAcceptPage({ initialToken = '', onNavigate }: InviteAcceptPageProps) {
  const { authorizedFetch, apiBaseUrl, isAuthenticated, user, rememberDestination } = useAuth();
  const { showToast } = useToast();
  const client = useMemo(
    () => createGroupsClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const startToken = extractInviteToken(initialToken);
  const [tokenInput, setTokenInput] = useState(startToken);
  const [activeToken, setActiveToken] = useState(startToken);
  const [preview, setPreview] = useState<InvitePreviewDto | null>(null);
  const [loading, setLoading] = useState(Boolean(startToken) && isAuthenticated);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    const trimmed = activeToken.trim();
    // The gateway only answers signed-in users, so wait for a session.
    if (!trimmed || !isAuthenticated) {
      return;
    }
    let cancelled = false;
    client
      .previewInvite(trimmed)
      .then((result) => {
        if (!cancelled) {
          setPreview(result);
          setPreviewError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(formatApiErrorMessage(err, 'Invite not found or unavailable.'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeToken, client, reloadNonce, isAuthenticated]);

  function goToSignIn() {
    if (activeToken) {
      rememberDestination(`/invites/${encodeURIComponent(activeToken)}`);
    }
    onNavigate('/login');
  }

  function handleLookup(event: FormEvent) {
    event.preventDefault();
    const token = extractInviteToken(tokenInput);
    if (!token) {
      setPreview(null);
      setPreviewError('Enter an invite token or code.');
      return;
    }
    setTokenInput(token);
    setLoading(isAuthenticated);
    setPreviewError(null);
    setActionError(null);
    setActiveToken(token);
    setReloadNonce((n) => n + 1);
    onNavigate(`/invites/${encodeURIComponent(token)}`);
  }

  async function handleAccept() {
    if (!activeToken || !user) {
      return;
    }
    setActing(true);
    setActionError(null);
    try {
      const accepted = await client.acceptInvite(activeToken, user.createdAt);
      showToast({
        tone: 'success',
        title: 'Joined group',
        message: `You are now a member of "${accepted.groupName}".`,
      });
      onNavigate(`/groups/${accepted.groupId}`);
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to accept invite.'));
    } finally {
      setActing(false);
    }
  }

  async function handleDecline() {
    if (!activeToken) {
      return;
    }
    setActing(true);
    setActionError(null);
    try {
      await client.declineInvite(activeToken);
      showToast({
        tone: 'info',
        title: 'Invite declined',
        message: 'You declined this group invitation.',
      });
      setLoading(true);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setActionError(formatApiErrorMessage(err, 'Unable to decline invite.'));
    } finally {
      setActing(false);
    }
  }

  const canRespond = Boolean(preview && preview.status === 'PENDING' && isAuthenticated && user);

  return (
    <div className="cu-groups-stack">
      <Card
        title="Group Invite"
        subtitle="Preview a CircleUp group invitation before accepting or declining."
        actions={
          <Button variant="ghost" size="sm" onClick={() => onNavigate('/groups')}>
            My groups
          </Button>
        }
      >
        <form className="cu-groups-toolbar" onSubmit={handleLookup} noValidate>
          <div className="cu-groups-search">
            <Input
              label="Invite token or code"
              placeholder="Paste invite token..."
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" size="md">
            Load invite
          </Button>
        </form>
      </Card>

      {loading && (
        <Card>
          <Spinner size="md" label="Loading invite preview..." />
        </Card>
      )}

      {!isAuthenticated && activeToken && (
        <Alert
          tone="info"
          title="Sign in to see this invite"
          actions={
            <Button variant="primary" size="sm" onClick={goToSignIn}>
              Sign in
            </Button>
          }
        >
          Sign in or create a CircleUp account, then you will come back here to accept or decline.
        </Alert>
      )}

      {!loading && previewError && (
        <Alert tone="danger" title="Invite unavailable">
          {previewError}
        </Alert>
      )}

      {!loading && !previewError && !preview && !(activeToken && !isAuthenticated) && (
        <Card>
          <EmptyState
            icon="I"
            title="Enter an invite code"
            description="Paste an invite link code above to view the group summary and respond."
          />
        </Card>
      )}

      {!loading && preview && (
        <Card
          title={preview.groupName}
          subtitle={
            preview.groupDescription?.trim()
              ? preview.groupDescription
              : 'No group description provided.'
          }
          actions={
            <Badge
              tone={
                preview.status === 'PENDING'
                  ? 'accent'
                  : preview.status === 'ACCEPTED'
                    ? 'success'
                    : 'warning'
              }
            >
              {preview.status}
            </Badge>
          }
        >
          <div className="cu-groups-stack">
            <dl className="cu-groups-dl">
              <dt>Members</dt>
              <dd>{preview.memberCount}</dd>
              <dt>Expires</dt>
              <dd>{new Date(preview.expiresAt).toLocaleString()}</dd>
            </dl>

            {actionError && (
              <Alert tone="danger" title="Cannot join group">
                {actionError}
              </Alert>
            )}

            {preview.status !== 'PENDING' && (
              <Alert tone="warning" title="Invite is no longer pending">
                Current invite status is {preview.status}.
              </Alert>
            )}

            {!isAuthenticated ? (
              <Alert
                tone="info"
                title="Sign in required to respond"
                actions={
                  <Button variant="primary" size="sm" onClick={goToSignIn}>
                    Sign in
                  </Button>
                }
              >
                Sign in with your CircleUp account to accept or decline this invitation.
              </Alert>
            ) : (
              <div className="cu-groups-actions">
                <Button
                  variant="primary"
                  disabled={!canRespond || acting}
                  loading={acting}
                  onClick={() => void handleAccept()}
                >
                  Accept invite
                </Button>
                <Button
                  variant="secondary"
                  disabled={!canRespond || acting}
                  onClick={() => void handleDecline()}
                >
                  Decline
                </Button>
              </div>
            )}
          </div>
        </Card>
      )}
    </div>
  );
}
