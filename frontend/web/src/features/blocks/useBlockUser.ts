import { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { useFriends } from '../friends/friendsContext.ts';
import { createBlocksClient } from './blocksClient.ts';

export interface BlockUserOptions {
  userId: string;
  displayName: string;
  onChanged?: (userId: string, blocked: boolean) => void;
  /** Known already (tests). */
  initial?: boolean;
}

/** Whether the signed-in user blocked someone, and blocking or unblocking them. */
export function useBlockUser({ userId, displayName, onChanged, initial }: BlockUserOptions) {
  const { authorizedFetch, apiBaseUrl, user } = useAuth();
  const { showToast } = useToast();
  const { changed } = useFriends();
  const client = useMemo(() => createBlocksClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const available = isFlagOn('FEATURE_USER_BLOCKS') && user?.id !== userId;
  const [blocked, setBlocked] = useState(initial ?? false);
  const [loading, setLoading] = useState(available && initial === undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!available || initial !== undefined) return;
    let cancelled = false;
    client
      .getBlockStatus(userId)
      .then((status) => {
        if (!cancelled) setBlocked(status.blockedByMe);
      })
      .catch(() => {
        if (!cancelled) setBlocked(false);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, userId, available, initial]);

  async function toggle() {
    if (!available || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = blocked ? await client.unblockUser(userId) : await client.blockUser(userId);
      setBlocked(next.blockedByMe);
      onChanged?.(userId, next.blockedByMe);
      changed();
      showToast({
        tone: 'success',
        title: next.blockedByMe ? 'User blocked' : 'User unblocked',
        message: next.blockedByMe
          ? `${displayName} is blocked and cannot call or message you.`
          : `${displayName} was removed from your blocked list.`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update block setting.');
    } finally {
      setBusy(false);
    }
  }

  return { available, blocked, loading, busy, error, clearError: () => setError(null), toggle };
}
