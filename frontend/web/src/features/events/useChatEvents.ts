import { useCallback, useMemo } from 'react';
import { useLiveData } from '../chat/cards/useLiveData.ts';
import { createEventsClient } from './eventsClient.ts';
import type { EventDto } from './types.ts';

const PAGE_SIZE = 100;

/** The events of a chat as they are now, shared by all its event cards. */
export interface ChatEvents {
  byId: ReadonlyMap<string, EventDto>;
  /** Every event was loaded, so one that is missing was deleted. */
  complete: boolean;
}

export function useChatEvents(
  authorizedFetch: (path: string, init?: RequestInit) => Promise<Response>,
  apiBaseUrl: string,
  groupId: string,
  enabled: boolean,
) {
  const client = useMemo(() => createEventsClient(authorizedFetch, apiBaseUrl), [authorizedFetch, apiBaseUrl]);
  const load = useCallback(async (): Promise<ChatEvents> => {
    const pages = await Promise.all(
      (['upcoming', 'past'] as const).map((when) => client.listGroupEvents(groupId, { when, page: 0, size: PAGE_SIZE })),
    );
    return {
      byId: new Map(pages.flatMap(({ items }) => items).map((event) => [event.eventId, event])),
      complete: pages.every(({ items, total }) => items.length >= total),
    };
  }, [client, groupId]);
  const { data: events, refresh } = useLiveData(load, enabled);
  return { events, refresh, client };
}
