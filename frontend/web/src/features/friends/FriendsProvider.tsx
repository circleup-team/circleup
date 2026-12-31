import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { useNotifications } from '../notifications/notificationsContext.ts';
import { createFriendsClient } from './friendsClient.ts';
import { FriendsContext, type FriendsContextValue } from './friendsContext.ts';

/** Keeps the number of incoming friend requests, and tells the pages when friends changed. */
export function FriendsProvider({ children }: { children: ReactNode }) {
  const { authorizedFetch, user } = useAuth();
  const { notifications } = useNotifications();
  const userId = user?.id;
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const [changes, setChanges] = useState(0);
  const [incoming, setIncoming] = useState<{ userId: string; count: number } | null>(null);
  const changed = useCallback(() => setChanges((count) => count + 1), []);

  // What others do arrives as a notification.
  const received = notifications.filter((item) => item.notificationType.startsWith('FRIEND_')).length;
  const version = changes + received;

  useEffect(() => {
    if (!userId || !isFlagOn('FEATURE_FRIENDS')) return;
    let cancelled = false;
    client.listRequests('incoming').then(
      (requests) => !cancelled && setIncoming({ userId, count: requests.length }),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [client, userId, version]);

  const incomingCount = incoming && incoming.userId === userId ? incoming.count : 0;
  const value = useMemo<FriendsContextValue>(
    () => ({ incomingCount, version, changed }),
    [incomingCount, version, changed],
  );
  return <FriendsContext value={value}>{children}</FriendsContext>;
}
