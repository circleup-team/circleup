import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createChatClient } from './chatClient.ts';
import type { GroupPresence } from './presence.ts';

const REFRESH_MS = 20_000;
const UNKNOWN: GroupPresence = new Map();

/** Who is online in a group, asked again every 20 seconds while the page is visible. */
export function useGroupPresence(groupId: string): GroupPresence {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  const client = useMemo(() => createChatClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const [state, setState] = useState<{ groupId: string; presence: GroupPresence } | null>(null);

  useEffect(() => {
    if (!groupId || !isFlagOn('FEATURE_PRESENCE')) return;
    let stopped = false;
    const load = () => {
      if (document.visibilityState === 'hidden') return;
      client
        .getPresence(groupId)
        .then((result) => {
          if (!stopped) setState({ groupId, presence: new Map(result.members.map((m) => [m.userId, m])) });
        })
        .catch(() => undefined); // The member count alone is shown.
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [client, groupId]);

  return state?.groupId === groupId ? state.presence : UNKNOWN;
}
