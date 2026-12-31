import { useMemo } from 'react';
import { Alert, Button } from '../../components/ui/index.ts';
import { MemberPhotosContext, memberPhotos } from '../../shared/photos/index.ts';
import type { FriendsClient } from './friendsClient.ts';
import { ListState } from './ListState.tsx';
import { PersonRow } from './PersonRow.tsx';
import type { FriendRequestDto } from './types.ts';
import { useFriendActions } from './useFriendActions.ts';
import { useFriendList } from './useFriendList.ts';

const loadRequests = async (client: FriendsClient) =>
  (await Promise.all([client.listRequests('incoming'), client.listRequests('outgoing')])).flat();

export interface FriendRequestsProps {
  /** Shows nothing at all while there are none. */
  hideWhenEmpty?: boolean;
  /** Known already (tests). */
  initial?: readonly FriendRequestDto[];
}

/** Requests that wait for my answer, and mine that wait for others. */
export function FriendRequests({ hideWhenEmpty = false, initial }: FriendRequestsProps) {
  const { items, error, retry } = useFriendList(loadRequests, initial);
  const actions = useFriendActions();
  const photos = useMemo(
    () => memberPhotos((items ?? []).flatMap(({ userId, avatarUrl }) => (userId ? [{ userId, avatarUrl }] : []))),
    [items],
  );
  const incoming = (items ?? []).filter((request) => request.direction === 'INCOMING');
  const outgoing = (items ?? []).filter((request) => request.direction === 'OUTGOING');
  const busy = actions.busy !== null;

  if (hideWhenEmpty && !error && !items?.length) return null;
  return (
    <MemberPhotosContext value={photos}>
      <ListState loading={items === null} error={error} onRetry={retry}>
        {actions.error && (
          <Alert tone="danger" onDismiss={actions.clearError}>
            {actions.error}
          </Alert>
        )}
        {(!hideWhenEmpty || incoming.length > 0) && (
          <section className="cu-friends-section" aria-labelledby="cu-friends-incoming">
            <h2 id="cu-friends-incoming">Incoming</h2>
            {incoming.length === 0 ? (
              <p className="cu-friends-note">No requests to answer.</p>
            ) : (
              <ul className="cu-friends-list">
                {incoming.map((request) => (
                  <PersonRow key={request.id} userId={request.userId} name={request.displayName}>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={`Decline ${request.displayName}`}
                      onClick={() => void actions.decline(request.id)}
                    >
                      Decline
                    </Button>
                    <Button
                      disabled={busy}
                      aria-label={`Accept ${request.displayName}`}
                      onClick={() => void actions.accept(request.id)}
                    >
                      Accept
                    </Button>
                  </PersonRow>
                ))}
              </ul>
            )}
          </section>
        )}
        {(!hideWhenEmpty || outgoing.length > 0) && (
          <section className="cu-friends-section" aria-labelledby="cu-friends-outgoing">
            <h2 id="cu-friends-outgoing">Outgoing</h2>
            {outgoing.length === 0 ? (
              <p className="cu-friends-note">You have not asked anyone who still has to answer.</p>
            ) : (
              <ul className="cu-friends-list">
                {outgoing.map((request) => (
                  <PersonRow key={request.id} userId={request.userId} name={request.displayName}>
                    <Button
                      variant="secondary"
                      disabled={busy}
                      aria-label={`Cancel request to ${request.displayName}`}
                      onClick={() => void actions.cancel(request.id)}
                    >
                      Cancel
                    </Button>
                  </PersonRow>
                ))}
              </ul>
            )}
          </section>
        )}
      </ListState>
    </MemberPhotosContext>
  );
}
