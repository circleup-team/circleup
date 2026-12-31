import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createFriendsClient } from './friendsClient.ts';
import { useFriends } from './friendsContext.ts';
import type { FriendAccessDto } from './types.ts';

export type FriendAccessMap = ReadonlyMap<string, FriendAccessDto>;

const NOBODY: FriendAccessMap = new Map();

/**
 * How I stand with these people. Someone who is missing is not known (yet): offer what was always offered, the
 * server decides.
 */
export function useFriendAccess(userIds: readonly string[], initial: FriendAccessMap = NOBODY) {
  const { authorizedFetch, user } = useAuth();
  const { version } = useFriends();
  const client = useMemo(() => createFriendsClient(authorizedFetch), [authorizedFetch]);
  const wanted = userIds.filter((id) => id && id !== user?.id).join(',');
  const enabled = isFlagOn('FEATURE_FRIENDS') && wanted !== '';
  const [state, setState] = useState({ wanted: '', access: initial });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    client.access(wanted.split(',')).then(
      (rows) => !cancelled && setState({ wanted, access: new Map(rows.map((row) => [row.userId, row])) }),
      () => !cancelled && setState((old) => ({ wanted, access: old.access })),
    );
    return () => {
      cancelled = true;
    };
  }, [client, enabled, wanted, version]);

  return { access: state.access, loading: enabled && state.wanted !== wanted && state.access.size === 0 };
}
