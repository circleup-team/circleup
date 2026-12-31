import { useMemo, useState } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { createFriendsClient } from './friendsClient.ts';
import { useFriends } from './friendsContext.ts';
import type { FriendRequestTarget } from './types.ts';

/** What can be done about a friend or a request. {@code busy} is what was given as its key while it runs. */
export function useFriendActions() {
  const { authorizedFetch } = useAuth();
  const { showNotice } = useToast();
  const { changed } = useFriends();
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Whether it worked. */
  async function run(key: string, action: () => Promise<void>): Promise<boolean> {
    if (busy !== null) return false;
    setBusy(key);
    setError(null);
    try {
      await action();
      return true;
    } catch (problem) {
      setError((problem as Error).message);
      return false;
    } finally {
      setBusy(null);
      changed();
    }
  }

  return {
    busy,
    error,
    clearError: () => setError(null),
    add: (key: string, target: FriendRequestTarget) =>
      run(key, async () => {
        const accepted = (await client.sendRequest(target)) === 'ACCEPTED';
        showNotice(accepted ? 'Friend added' : 'Request sent');
      }),
    accept: (requestId: string) =>
      run(requestId, async () => {
        await client.accept(requestId);
        showNotice('Friend added');
      }),
    decline: (requestId: string) => run(requestId, () => client.decline(requestId)),
    cancel: (requestId: string) => run(requestId, () => client.cancel(requestId)),
    remove: (userId: string) => run(userId, () => client.remove(userId)),
  };
}

export type FriendActions = ReturnType<typeof useFriendActions>;
