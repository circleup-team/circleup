import { useMemo } from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { createEventsClient, type EventsClient } from './eventsClient.ts';

/** An events client on the signed-in user's session. */
export function useEventsClient(override?: EventsClient): EventsClient {
  const { authorizedFetch, apiBaseUrl } = useAuth();
  return useMemo(
    () => override ?? createEventsClient(authorizedFetch, apiBaseUrl),
    [override, authorizedFetch, apiBaseUrl],
  );
}
