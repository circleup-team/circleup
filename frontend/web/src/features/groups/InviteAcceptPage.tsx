import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  useToast,
} from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { onboardingInviteAccepted, pendingOnboarding } from '../friends/onboardingState.ts';
import { createGroupsClient } from './groupsClient.ts';
import { GroupsApiError, type InviteDto, type InvitePreviewDto } from './types.ts';
import { extractInviteToken, formatApiErrorMessage } from './validation.ts';
import './groups.css';
import { BRAND_NAME } from '../../shared/brand.ts';
import { clockOptions } from '../../shared/preferences/index.ts';

export interface InviteAcceptPageProps {
  initialToken?: string;
  onNavigate: (path: string) => void;
}

interface DetailedErrorState {
  status?: number;
  code?: string;
  message: string;
}

function toDetailedError(err: unknown, fallback: string): DetailedErrorState {
  if (err instanceof GroupsApiError) {
    return {
      status: err.status,
      code: err.error,
      message: formatApiErrorMessage(err, fallback),
    };
  }
  return {
    message: formatApiErrorMessage(err, fallback),
  };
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
  const [previewError, setPreviewError] = useState<DetailedErrorState | null>(null);
  const [actionError, setActionError] = useState<DetailedErrorState | null>(null);
  const [pendingApprovalGroup, setPendingApprovalGroup] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  /** Just signed up through this link: the steps after signing up come next, not the group. */
  const onboarding = pendingOnboarding(user?.id) !== null;

  function openGroup(groupId: string) {
    if (user && pendingOnboarding(user.id)) {
      onboardingInviteAccepted(user.id, groupId);
      onNavigate('/welcome');
    } else {
      onNavigate(`/groups/${groupId}`);
    }
  }

  const [myInvites, setMyInvites] = useState<InviteDto[]>([]);
  const [myInvitesLoading, setMyInvitesLoading] = useState(false);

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
          setPreviewError(toDetailedError(err, 'Invite not found or unavailable.'));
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

  // Whichever way they sign in or register from here, also with the buttons at the top, they come back.
  useEffect(() => {
    if (activeToken && !isAuthenticated) {
      rememberDestination(`/invites/${encodeURIComponent(activeToken)}`);
    }
  }, [activeToken, isAuthenticated, rememberDestination]);

  function goToSignIn() {
    onNavigate('/login');
  }

  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setMyInvitesLoading(true);
      client
        .listMyInvites(0, 20, 'PENDING')
        .then((page) => {
          if (!cancelled) {
            setMyInvites(page.content);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMyInvites([]);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setMyInvitesLoading(false);
          }
        });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [client, isAuthenticated, user?.id, reloadNonce]);

  function handleLookup(event: FormEvent) {
    event.preventDefault();
    const token = extractInviteToken(tokenInput);
    if (!token) {
      setPreview(null);
      setPreviewError({ message: 'Enter an invite token or code.' });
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
    setPendingApprovalGroup(null);
    try {
      const accepted = await client.acceptInvite(activeToken);
      if (accepted.pendingApproval) {
        setPendingApprovalGroup(accepted.groupName);
        if (onboarding) onboardingInviteAccepted(user.id);
        return;
      }
      showToast({
        tone: 'success',
        title: 'Joined group',
        message: `You are now a member of "${accepted.groupName}".`,
      });
      openGroup(accepted.groupId);
    } catch (err) {
      if (preview && err instanceof GroupsApiError && err.status === 409) {
        showToast({ tone: 'info', title: 'Already a member', message: `You are in "${preview.groupName}".` });
        openGroup(preview.groupId);
        return;
      }
      setActionError(toDetailedError(err, 'Unable to accept invite.'));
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
      // A link stays open for others, so there is nothing new to show here.
      onNavigate(onboarding ? '/welcome' : '/groups');
    } catch (err) {
      setActionError(toDetailedError(err, 'Unable to decline invite.'));
    } finally {
      setActing(false);
    }
  }

  const canRespond = Boolean(preview && preview.status === 'PENDING' && isAuthenticated && user);

  return (
    <div className="cu-groups-stack cu-invite-accept-wrap">
      <Card
        title="Group Invite"
        subtitle={`Preview a ${BRAND_NAME} group invitation before accepting or declining.`}
        actions={
          onboarding ? (
            <Button
              variant={pendingApprovalGroup || previewError ? 'primary' : 'ghost'}
              size="sm"
              onClick={() => onNavigate('/welcome')}
            >
              {pendingApprovalGroup || previewError ? 'Continue' : 'Skip'}
            </Button>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/groups')}>
              My groups
            </Button>
          )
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
        <Card aria-busy="true" aria-label="Loading invite preview">
          <div className="cu-skeleton cu-skeleton-title" />
          <div className="cu-skeleton cu-skeleton-line" />
          <div className="cu-skeleton cu-skeleton-line cu-skeleton-line-short" />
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
          Sign in or create a {BRAND_NAME} account, then you will come back here to accept or decline.
        </Alert>
      )}

      {!loading && previewError && (
        <Alert tone="danger" title="Invite unavailable">
          {previewError.status && (
            <div className="cu-groups-error-meta">
              <Badge tone="danger">HTTP {previewError.status}</Badge>
              {previewError.code && <Badge tone="neutral">{previewError.code}</Badge>}
            </div>
          )}
          <div>{previewError.message}</div>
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
              <dd>{new Date(preview.expiresAt).toLocaleString(undefined, clockOptions())}</dd>
            </dl>

            {actionError && (
              <Alert tone="danger" title="Cannot join group">
                {actionError.status && (
                  <div className="cu-groups-error-meta">
                    <Badge tone="danger">HTTP {actionError.status}</Badge>
                    {actionError.code && <Badge tone="neutral">{actionError.code}</Badge>}
                  </div>
                )}
                <div>{actionError.message}</div>
              </Alert>
            )}

            {pendingApprovalGroup && (
              <Alert tone="info" title="Join request submitted">
                Waiting for the group owner to approve your request to join &ldquo;{pendingApprovalGroup}&rdquo;.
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
                Sign in with your {BRAND_NAME} account to accept or decline this invitation.
              </Alert>
            ) : (
              <div className="cu-groups-actions cu-invite-actions">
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

      {isAuthenticated && !myInvitesLoading && myInvites.length > 0 && (
        <Card
          title="Pending invites for you"
          subtitle={`Direct invitations addressed to your ${BRAND_NAME} account.`}
        >
          <div className="cu-groups-grid">
            {myInvites.map((item) => (
              <Card
                key={item.id}
                title={item.groupName}
                actions={<Badge tone="accent">{item.channel}</Badge>}
                footer={
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setTokenInput(item.token);
                      setActiveToken(item.token);
                      setLoading(true);
                      onNavigate(`/invites/${encodeURIComponent(item.token)}`);
                    }}
                  >
                    Review invite
                  </Button>
                }
              >
                <div className="cu-groups-card-meta">
                  <span>Expires {new Date(item.expiresAt).toLocaleDateString()}</span>
                </div>
              </Card>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}