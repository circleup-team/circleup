import { useEffect, useState } from 'react';
import type { GroupsClient } from '../groups/groupsClient.ts';
import type { GroupDto } from '../groups/types.ts';
import { formatApiErrorMessage } from '../groups/validation.ts';

/** Every group of the user by name; null while loading. */
export function useAllGroups(client: GroupsClient): { groups: GroupDto[] | null; error: string | null } {
  const [groups, setGroups] = useState<GroupDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const all = new Map<string, GroupDto>();
      for (let page = 0, last = false; !last && !cancelled; page += 1) {
        const result = await client.listGroups({ page, size: 50, sortBy: 'name', sortDir: 'asc' });
        result.content.forEach((group) => all.set(group.id, group));
        last = result.last;
      }
      if (!cancelled) setGroups([...all.values()]);
    })().catch((err) => {
      if (!cancelled) setError(formatApiErrorMessage(err, 'Could not load your groups.'));
    });
    return () => {
      cancelled = true;
    };
  }, [client]);
  return { groups, error };
}
