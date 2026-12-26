import { useCallback, useEffect, useState } from 'react';
import { isFlagOn } from '../../shared/flags/index.ts';
import { emitGroupListEvent, onGroupListEvent } from './groupListEvents.ts';
import type { GroupSettingsChange, GroupSettingsMap } from './groupSettings.ts';
import type { GroupsClient } from './groupsClient.ts';

const NONE: GroupSettingsMap = new Map();

/** Your muted and archived groups; a change made anywhere shows everywhere. */
export function useGroupSettings(client: GroupsClient) {
  const [settings, setSettings] = useState<GroupSettingsMap>(NONE);

  useEffect(() => {
    if (!isFlagOn('FEATURE_GROUP_MUTE_ARCHIVE')) return;
    let cancelled = false;
    client
      .listGroupSettings()
      .then((list) => {
        if (!cancelled) setSettings(new Map(list.map((item) => [item.groupId, item])));
      })
      .catch(() => undefined); // Every group is simply in the list.
    return () => {
      cancelled = true;
    };
  }, [client]);

  useEffect(
    () =>
      onGroupListEvent((event) => {
        if (event.type !== 'settings') return;
        setSettings((all) => new Map(all).set(event.settings.groupId, event.settings));
      }),
    [],
  );

  const change = useCallback(
    async (groupId: string, wanted: GroupSettingsChange) => {
      emitGroupListEvent({ type: 'settings', settings: await client.updateGroupSettings(groupId, wanted) });
    },
    [client],
  );

  return { settings, change };
}
