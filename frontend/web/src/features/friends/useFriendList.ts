import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { createFriendsClient, type FriendsClient } from './friendsClient.ts';
import { useFriends } from './friendsContext.ts';

/**
 * Loads one of the lists and loads it again when friends changed. {@code items} is null until the first answer,
 * and stays while it loads again.
 */
export function useFriendList<T>(load: (client: FriendsClient) => Promise<T[]>, initial?: readonly T[]) {
  const { authorizedFetch } = useAuth();
  const { version } = useFriends();
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const [items, setItems] = useState<readonly T[] | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    load(client).then(
      (loaded) => {
        if (cancelled) return;
        setItems(loaded);
        setError(null);
      },
      (problem: Error) => !cancelled && setError(problem.message),
    );
    return () => {
      cancelled = true;
    };
  }, [client, load, version, attempt]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((count) => count + 1);
  }, []);
  return { items, error, retry };
}
