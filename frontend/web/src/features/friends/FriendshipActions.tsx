import { useState } from 'react';
import { Button } from '../../components/ui/index.ts';
import type { FriendAccessDto } from './types.ts';
import { useFriendActions } from './useFriendActions.ts';
import './friends.css';

export interface FriendshipActionsProps {
  name: string;
  access: FriendAccessDto;
}

/** On a profile: ask, answer, take back, or end the friendship. */
export function FriendshipActions({ name, access }: FriendshipActionsProps) {
  const actions = useFriendActions();
  const [removing, setRemoving] = useState(false);
  const { userId, relation, requestId } = access;
  const busy = actions.busy !== null;
  if (access.blocked) return null;

  return (
    <div className="cu-friends-ship">
      {relation === 'NONE' && (
        <Button variant="secondary" fullWidth loading={busy} onClick={() => void actions.add(userId, { userId })}>
          Add friend
        </Button>
      )}
      {relation === 'OUTGOING' && requestId && (
        <Button variant="secondary" fullWidth loading={busy} onClick={() => void actions.cancel(requestId)}>
          Cancel friend request
        </Button>
      )}
      {relation === 'INCOMING' && requestId && (
        <>
          <p>{name} sent you a friend request.</p>
          <div className="cu-friends-pair">
            <Button variant="secondary" disabled={busy} onClick={() => void actions.decline(requestId)}>
              Decline
            </Button>
            <Button disabled={busy} onClick={() => void actions.accept(requestId)}>
              Accept
            </Button>
          </div>
        </>
      )}
      {relation === 'FRIEND' && !removing && (
        <Button variant="secondary" fullWidth onClick={() => setRemoving(true)}>
          Remove friend
        </Button>
      )}
      {relation === 'FRIEND' && removing && (
        <>
          <p>Remove {name} from your friends?</p>
          <div className="cu-friends-pair">
            <Button variant="secondary" disabled={busy} onClick={() => setRemoving(false)}>
              Keep
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void actions.remove(userId)}>
              Remove
            </Button>
          </div>
        </>
      )}
      {actions.error && (
        <p className="cu-field-error" role="alert">
          {actions.error}
        </p>
      )}
    </div>
  );
}
