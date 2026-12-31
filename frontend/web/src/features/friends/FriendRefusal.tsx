import { Button } from '../../components/ui/index.ts';
import { refusalText } from './friendLogic.ts';
import type { FriendAccessDto } from './types.ts';
import { useFriendActions } from './useFriendActions.ts';
import './friends.css';

export interface FriendRefusalProps {
  userId: string;
  name: string;
  access: FriendAccessDto | undefined;
  /** What to say instead of what follows from {@code access}. */
  text?: string;
}

/** Stands where Message or Call would be: why not, and the way to change that. */
export function FriendRefusal({ userId, name, access, text }: FriendRefusalProps) {
  const actions = useFriendActions();
  const reason = text ?? refusalText(name, access);
  if (!reason) return null;
  const { relation, requestId } = access ?? {};
  return (
    <div className="cu-friends-refusal">
      <p>{reason}</p>
      {access && !access.blocked && relation === 'NONE' && (
        <Button variant="secondary" loading={actions.busy !== null} onClick={() => void actions.add(userId, { userId })}>
          Add friend
        </Button>
      )}
      {access && !access.blocked && relation === 'INCOMING' && requestId && (
        <Button variant="secondary" loading={actions.busy !== null} onClick={() => void actions.accept(requestId)}>
          Accept request
        </Button>
      )}
      {access && !access.blocked && relation === 'OUTGOING' && <p>Friend request sent</p>}
      {actions.error && (
        <p className="cu-field-error" role="alert">
          {actions.error}
        </p>
      )}
    </div>
  );
}
