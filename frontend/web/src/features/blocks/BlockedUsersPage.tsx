import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Badge, Button, Card, EmptyState, Spinner, useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { MemberPhotosContext, UserAvatar, memberPhotos } from '../../shared/photos/index.ts';
import { useFriends } from '../friends/friendsContext.ts';
import { createBlocksClient } from './blocksClient.ts';
import type { BlockedUserDto } from './types.ts';
import './blocks.css';

export interface BlockedUsersPageProps {
  onNavigate: (path: string) => void;
  /** Optional pre-seeded list for isolated tests. */
  initialBlocked?: readonly BlockedUserDto[];
}

export function BlockedUsersPage({ onNavigate, initialBlocked }: BlockedUsersPageProps) {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const { showToast } = useToast();
  const { changed } = useFriends();
  const client = useMemo(
    () => createBlocksClient(authorizedFetch, apiBaseUrl),
    [authorizedFetch, apiBaseUrl],
  );

  const enabled = isFlagOn('FEATURE_USER_BLOCKS');
  const [blocked, setBlocked] = useState<BlockedUserDto[] | null>(() =>
    initialBlocked ? [...initialBlocked] : enabled ? null : [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const photos = useMemo(
    () => memberPhotos((blocked ?? []).map((item) => ({ userId: item.userId, avatarUrl: item.avatarUrl }))),
    [blocked],
  );

  useEffect(() => {
    if (!enabled || (initialBlocked !== undefined && reloadNonce === 0)) return;
    let cancelled = false;
    client
      .listBlockedUsers()
      .then((rows) => {
        if (cancelled) return;
        setBlocked(rows);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setBlocked([]);
        setError(err instanceof Error ? err.message : 'Unable to load blocked users.');
      });
    return () => {
      cancelled = true;
    };
  }, [client, enabled, initialBlocked, reloadNonce]);

  const handleRetry = useCallback(() => {
    setError(null);
    setBlocked(null);
    setReloadNonce((n) => n + 1);
  }, []);

  async function handleUnblock(item: BlockedUserDto) {
    if (busyId) return;
    setBusyId(item.userId);
    try {
      await client.unblockUser(item.userId);
      changed();
      setBlocked((current) => (current ?? []).filter((entry) => entry.userId !== item.userId));
      showToast({
        tone: 'success',
        title: 'User unblocked',
        message: `${item.displayName} was removed from your blocked list.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unblock this user.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <MemberPhotosContext value={photos}>
      <div className="cu-page-scroll">
        <div className="cu-blocks-stack">
          <Card
            title="Blocked users"
            subtitle="Blocked users cannot call or message you. Blocking is silent and never notifies them."
            actions={
              <div className="cu-groups-actions">
                <Badge tone="neutral">{blocked ? blocked.length : 0}</Badge>
                <Button variant="secondary" size="sm" onClick={() => onNavigate('/groups')}>
                  Back to groups
                </Button>
              </div>
            }
          >
            {!enabled ? (
              <EmptyState
                title="Blocking is unavailable"
                description="User blocking is currently switched off for this environment."
              />
            ) : blocked === null ? (
              <Spinner size="md" label="Loading blocked users..." />
            ) : error ? (
              <Alert
                tone="danger"
                title="Could not load blocked users"
                actions={
                  <Button variant="secondary" size="sm" onClick={handleRetry}>
                    Retry
                  </Button>
                }
              >
                {error}
              </Alert>
            ) : blocked.length === 0 ? (
              <EmptyState
                title="No blocked users"
                description="When you block a member from their profile, they appear here so you can unblock them anytime."
              />
            ) : (
              <ul className="cu-blocks-list" aria-label="Blocked users">
                {blocked.map((item) => (
                  <li key={item.userId} className="cu-blocks-row">
                    <UserAvatar id={item.userId} name={item.displayName} size={42} />
                    <div className="cu-blocks-info">
                      <span className="cu-blocks-name">{item.displayName}</span>
                      <span className="cu-blocks-date">
                        Blocked {new Date(item.blockedAt).toLocaleDateString()}
                      </span>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busyId === item.userId}
                      disabled={busyId !== null}
                      onClick={() => void handleUnblock(item)}
                    >
                      Unblock
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </MemberPhotosContext>
  );
}
