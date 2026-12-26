import { current, validPoint, type Marker } from '../../location/api.ts';
import { applyEvent, feed, type Update } from '../../location/live.ts';
import type { CardHost } from './types.ts';

export type GroupLocationState = {
  status: 'loading' | 'loaded' | 'error';
  markers: Marker[];
};

type Entry = {
  state: GroupLocationState;
  listeners: Set<() => void>;
  inFlight: Promise<void> | null;
  lastRefresh: number;
  stopFeed: (() => void) | null;
  feedToken: string | null;
  expiryTimer: ReturnType<typeof setInterval> | null;
  fetcher: CardHost['authorizedFetch'];
  apiBaseUrl?: string;
  accessToken?: string | null;
};

const entries = new Map<string, Entry>();

function emit(entry: Entry) {
  entry.listeners.forEach((listener) => listener());
}

function setState(entry: Entry, next: GroupLocationState) {
  entry.state = next;
  emit(entry);
}

async function fetchMarkers(groupId: string, entry: Entry) {
  if (entry.inFlight) return entry.inFlight;
  entry.lastRefresh = Date.now();
  const path = '/groups/' + encodeURIComponent(groupId) + '/location';
  const task = (async () => {
    try {
      const response = await entry.fetcher(path, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) {
        if (entry.state.status === 'loading') setState(entry, { status: 'error', markers: [] });
        return;
      }
      const raw = (await response.json()) as Marker[];
      const markers = Array.isArray(raw)
        ? raw.filter((m) => m.shareId && m.userId && typeof m.name === 'string' && validPoint(m) && current(m))
        : [];
      setState(entry, { status: 'loaded', markers });
    } catch {
      if (entry.state.status === 'loading') setState(entry, { status: 'error', markers: [] });
    } finally {
      entry.inFlight = null;
    }
  })();
  entry.inFlight = task;
  return task;
}

function ensureFeed(groupId: string, entry: Entry) {
  const { apiBaseUrl, accessToken } = entry;
  if (!apiBaseUrl || !accessToken || !apiBaseUrl.startsWith('https:')) {
    entry.stopFeed?.();
    entry.stopFeed = null;
    entry.feedToken = null;
    return;
  }
  if (entry.stopFeed && entry.feedToken === accessToken) return;
  entry.stopFeed?.();
  entry.feedToken = accessToken;
  entry.stopFeed = feed(
    apiBaseUrl,
    groupId,
    accessToken,
    () => {
      void fetchMarkers(groupId, entry);
    },
    (event: Update) => {
      const known = entry.state.markers.some((m) => m.shareId === event.shareId && m.userId === event.userId);
      if (known) {
        setState(entry, { status: 'loaded', markers: applyEvent(entry.state.markers, event) });
      } else if (event.type === 'POSITION' && Date.now() - entry.lastRefresh >= 1000) {
        void fetchMarkers(groupId, entry);
      }
    },
    () => undefined,
  );
}

/**
 * Shared per-group subscription so multiple location cards inside a chat share one REST snapshot
 * and one `/ws/location` connection, tearing both down when the last card unmounts.
 */
export function subscribeGroupLocations(
  groupId: string,
  host: CardHost,
  onChange: (state: GroupLocationState) => void,
): () => void {
  let entry = entries.get(groupId);
  if (!entry) {
    entry = {
      state: { status: 'loading', markers: [] },
      listeners: new Set(),
      inFlight: null,
      lastRefresh: 0,
      stopFeed: null,
      feedToken: null,
      expiryTimer: null,
      fetcher: host.authorizedFetch,
      apiBaseUrl: host.apiBaseUrl,
      accessToken: host.accessToken,
    };
    entries.set(groupId, entry);
  } else {
    entry.fetcher = host.authorizedFetch;
    entry.apiBaseUrl = host.apiBaseUrl;
    entry.accessToken = host.accessToken;
  }

  const listener = () => onChange(entry!.state);
  entry.listeners.add(listener);
  onChange(entry.state);

  if (entry.state.status === 'loading' || Date.now() - entry.lastRefresh > 15_000) {
    void fetchMarkers(groupId, entry);
  }
  ensureFeed(groupId, entry);

  if (!entry.expiryTimer) {
    entry.expiryTimer = setInterval(() => {
      if (entry!.state.markers.some((m) => !current(m))) {
        setState(entry!, {
          status: entry!.state.status,
          markers: entry!.state.markers.filter((m) => current(m)),
        });
      }
    }, 5000);
  }

  return () => {
    entry!.listeners.delete(listener);
    if (entry!.listeners.size === 0) {
      entry!.stopFeed?.();
      entry!.stopFeed = null;
      entry!.feedToken = null;
      if (entry!.expiryTimer) {
        clearInterval(entry!.expiryTimer);
        entry!.expiryTimer = null;
      }
      entries.delete(groupId);
    }
  };
}

export function refreshGroupLocations(groupId: string) {
  const entry = entries.get(groupId);
  if (entry && Date.now() - entry.lastRefresh >= 1000) {
    void fetchMarkers(groupId, entry);
  }
}

