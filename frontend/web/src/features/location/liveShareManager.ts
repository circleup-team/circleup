import { current, MapError, type LocationApi, type Point, type Rules, type Share } from './api.ts';
import { tracker } from './live.ts';

export type ActiveShareState = {
  share?: Share;
  rules?: Rules;
  tracking: boolean;
  busy: boolean;
  error: string;
};

type GroupEntry = {
  state: ActiveShareState;
  listeners: Set<() => void>;
  watcher: ReturnType<typeof tracker>;
  api: LocationApi;
  stopTimer: ReturnType<typeof setInterval> | null;
};

const entries = new Map<string, GroupEntry>();

function key(userId: string, groupId: string) {
  return `${userId}/${groupId}`;
}

function emit(entry: GroupEntry) {
  entry.listeners.forEach((fn) => fn());
}

function set(entry: GroupEntry, patch: Partial<ActiveShareState>) {
  entry.state = { ...entry.state, ...patch };
  emit(entry);
}

function ensureEntry(userId: string, groupId: string, api: LocationApi): GroupEntry {
  const id = key(userId, groupId);
  let entry = entries.get(id);
  if (!entry) {
    entry = {
      state: { tracking: false, busy: false, error: '' },
      listeners: new Set(),
      watcher: tracker(),
      api,
      stopTimer: null,
    };
    entries.set(id, entry);
  } else {
    entry.api = api;
  }
  if (!entry.stopTimer) {
    entry.stopTimer = setInterval(() => {
      if (entry!.state.share && !current(entry!.state.share)) {
        entry!.watcher.stop();
        set(entry!, { share: undefined, tracking: false, error: '' });
      }
    }, 1000);
  }
  return entry;
}

export function subscribeLiveShare(
  userId: string,
  groupId: string,
  api: LocationApi,
  onChange: (state: ActiveShareState) => void,
): () => void {
  const entry = ensureEntry(userId, groupId, api);
  const listener = () => onChange(entry.state);
  entry.listeners.add(listener);
  onChange(entry.state);
  return () => {
    entry.listeners.delete(listener);
  };
}

export async function refreshLiveShare(userId: string, groupId: string, api: LocationApi): Promise<ActiveShareState> {
  const entry = ensureEntry(userId, groupId, api);
  try {
    const snap = await api.snapshot(AbortSignal.timeout(15000));
    if (entry.state.tracking && snap.live?.id !== entry.state.share?.id) {
      entry.watcher.stop();
      set(entry, { share: snap.live, rules: snap.rules, tracking: false, error: '' });
    } else {
      set(entry, { share: snap.live, rules: snap.rules, error: '' });
    }
  } catch (err) {
    const message = err instanceof MapError ? err.message : 'Unable to load location settings.';
    set(entry, { error: message });
  }
  return entry.state;
}

export async function startLiveShare(
  userId: string,
  groupId: string,
  api: LocationApi,
  minutes: number,
  initialPoint?: Point,
): Promise<Share | null> {
  const entry = ensureEntry(userId, groupId, api);
  if (entry.state.busy) return null;
  if (typeof window === 'undefined' || !window.isSecureContext) {
    set(entry, { error: 'Use HTTPS or localhost to share live location.' });
    return null;
  }
  let geo: Geolocation | undefined;
  try { geo = navigator.geolocation; } catch { /* blocked */ }
  if (!geo) {
    set(entry, { error: 'Geolocation is unavailable in this browser.' });
    return null;
  }
  set(entry, { busy: true, error: '' });
  try {
    const rules = entry.state.rules ?? (await api.snapshot(AbortSignal.timeout(15000))).rules;
    const existing = entry.state.share && current(entry.state.share) ? entry.state.share : undefined;
    const share = existing ?? (await api.start(minutes, rules.maxLiveShareDurationMinutes));
    set(entry, { share, rules });

    if (initialPoint) {
      void api.position(share.id, initialPoint, AbortSignal.timeout(10000)).catch(() => undefined);
    }

    if (!entry.state.tracking) {
      const started = entry.watcher.start(
        geo,
        Date.parse(share.expiresAt!),
        rules.minSecondsBetweenUpdates,
        async (point, signal) => {
          await entry.api.position(share.id, point, signal);
        },
        (reason) => {
          void stopLiveShare(userId, groupId, entry.api, reason);
        },
      );
      set(entry, { tracking: started });
    }
    return share;
  } catch (err) {
    const message = err instanceof MapError ? err.message : 'Could not start live location sharing.';
    set(entry, { error: message });
    return null;
  } finally {
    set(entry, { busy: false });
  }
}

export async function stopLiveShare(
  userId: string,
  groupId: string,
  api: LocationApi,
  reason = '',
): Promise<void> {
  const entry = ensureEntry(userId, groupId, api);
  const share = entry.state.share;
  entry.watcher.stop();
  set(entry, { tracking: false });
  if (!share) return;
  set(entry, { busy: true, error: reason });
  try {
    await api.stop(share.id);
    set(entry, { share: undefined, tracking: false, error: reason });
  } catch (err) {
    const message = err instanceof MapError ? err.message : 'Could not stop sharing.';
    set(entry, { error: message });
  } finally {
    set(entry, { busy: false });
  }
}

export function stopLocalLiveShareWatch(userId: string, groupId: string) {
  const id = key(userId, groupId);
  const entry = entries.get(id);
  if (!entry) return;
  entry.watcher.stop();
  if (entry.stopTimer) {
    clearInterval(entry.stopTimer);
    entry.stopTimer = null;
  }
  if (entry.listeners.size === 0) entries.delete(id);
  else set(entry, { tracking: false });
}

