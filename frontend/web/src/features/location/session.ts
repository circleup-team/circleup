import { current, MapError, type LocationApi, type Marker, type Point, type Rules, type Share } from './api.ts';
import { applyEvent, tracker, type Update } from './live.ts';

type State = {
  markers: Marker[];
  live?: Share;
  rules?: Rules;
  tracking: boolean;
  connected: boolean;
  busy: boolean;
  error: string;
  notice: string;
};
const empty: State = { live: undefined, rules: undefined, markers: [], connected: false, tracking: false, busy: false, error: '', notice: '' };

export function mapSession(group: string, user: string, api: LocationApi) {
  let state = empty;
  const listeners = new Set<() => void>();
  const watcher = tracker();
  let epoch = 0;
  let read: AbortController | undefined;
  let queued = false;
  const changes = new Map<string, Update>();
  let trackingId: string | undefined;
  let visible = false;
  function set(patch: Partial<State>) {
    state = { ...state, ...patch };
    listeners.forEach(fn => fn());
  }
  let stopping = false;
  function halt() {
    watcher.stop();
    trackingId = undefined;
  }
  function clear(error = '') {
    epoch++;
    stopping = false;
    halt();
    read?.abort();
    read = undefined;
    changes.clear();
    queued = false;
    const notice = error && state.live
      ? 'Device updates stopped. Your last position may remain visible until the share expires. Retry to check or stop it.'
      : '';
    set({ ...empty, error, notice });
  }
  function fail(error: unknown, fatal = false) {
    const message = error instanceof MapError ? error.message : 'Location data is unavailable. Please retry.';
    if (fatal || (error instanceof MapError && [401, 403, 422].includes(error.status))) clear(message);
    else set({ error: message });
  }
  async function sync() {
    if (!visible) return;
    if (read || state.busy) { queued = true; return; }
    queued = false;
    const request = new AbortController();
    read = request;
    changes.clear();
    try {
      const data = await api.snapshot(request.signal);
      if (read !== request) return;
      for (const event of changes.values()) {
        data.markers = applyEvent(data.markers, event);
        if (event.type === 'SHARE_ENDED' && data.live?.id === event.shareId) data.live = undefined;
      }
      if (trackingId && (data.live?.id !== trackingId ||
          state.rules?.minSecondsBetweenUpdates !== data.rules.minSecondsBetweenUpdates)) halt();
      set({ ...data, tracking: !!trackingId });
    } catch (error) {
      if (read === request) fail(error, true);
    } finally {
      if (read === request) {
        read = undefined;
        changes.clear();
        if (queued) void sync();
      }
    }
  }
  let lastDiscovery = 0;
  function onEvent(e: Update) {
    if (e.groupId !== group || !state.rules) return;
    if (read) changes.set(e.shareId, e);
    const known = state.markers.some(m => m.shareId === e.shareId && m.userId === e.userId);
    if (e.type === 'SHARE_ENDED' && state.live?.id === e.shareId && e.userId === user) {
      halt();
      set({ live: undefined, tracking: false, notice: 'Sharing ended.' });
    }
    if (known) set({ markers: applyEvent(state.markers, e) });
    else if (e.type === 'POSITION' && Date.now() - lastDiscovery >= 1000) {
      lastDiscovery = Date.now();
      void sync();
    }
  }
  async function act(fn: (valid: () => boolean) => Promise<void>) {
    if (!visible || state.busy) return;
    const id = epoch;
    read?.abort();
    read = undefined;
    changes.clear();
    set({ busy: true, error: '', notice: '' });
    try { await fn(() => id === epoch); }
    catch (error) { if (id === epoch) fail(error); }
    finally {
      if (id === epoch) {
        set({ busy: false });
        void sync();
      }
    }
  }
  function stop(reason = '') {
    const live = state.live;
    if (!live || stopping) return;
    stopping = true;
    halt();
    set({ tracking: false });
    // A pin operation must never prevent an immediate stop.
    if (state.busy) { epoch++; set({ busy: false }); }
    return act(async valid => {
      try {
        await api.stop(live.id);
        if (valid()) set({ live: undefined, notice: reason || 'Sharing stopped.', markers: state.markers.filter(m => m.shareId !== live.id) });
      } catch (error) {
        if (valid()) set({ notice: reason + ' Device updates stopped. Server stop is unconfirmed.' });
        throw error;
      } finally {
        if (valid()) stopping = false;
      }
    });
  }
  return {
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    snapshot: () => state,
    open() { visible = true; void sync(); },
    close() { visible = false; clear(); },
    poll() { if (state.rules) void sync(); },
    refresh() { set({ error: '' }); void sync(); },
    online() { if (state.rules) { set({ connected: true }); void sync(); } },
    offline() { if (state.rules) { set({ connected: false }); void sync(); } },
    onEvent,
    tick() {
      if (state.live && !current(state.live)) {
        halt();
        set({ live: undefined, tracking: false, notice: 'Sharing expired.' });
      }
      if (state.markers.some(m => !current(m))) set({ markers: state.markers.filter(m => current(m)) });
    },
    stop,
    start(minutes: number, geo: Geolocation | undefined, secure: boolean) {
      const rules = state.rules;
      if (!rules || state.tracking) return;
      if (!secure || !geo) {
        set({ error: secure ? 'Geolocation is unavailable in this browser.' : 'Use HTTPS or a secure localhost page to share.' });
        return;
      }
      return act(async valid => {
        const existing = state.live;
        const share = existing ?? await api.start(minutes, rules.maxLiveShareDurationMinutes);
        if (!valid()) {
          if (!existing && share.groupId === group) await api.stop(share.id);
          return;
        }
        if (share.groupId !== group || share.type !== 'LIVE' || !current(share)) throw new MapError(410);
        set({ live: share });
        trackingId = share.id;
        const started = watcher.start(geo, Date.parse(share.expiresAt!), rules.minSecondsBetweenUpdates,
          async (point, signal) => {
            const result = await api.position(share.id, point, signal);
            if (!signal.aborted && result.accepted && !state.connected) void sync();
          }, reason => { void stop(reason); });
        if (valid()) set({ tracking: started });
      });
    },
    pin(point: Point, label: string) {
      if (!state.rules) return;
      return act(async valid => {
        await api.pin(point, label);
        if (valid()) set({ notice: 'Pin added.' });
      });
    },
    remove(id: string) {
      if (!state.markers.some(m => m.type === 'PIN' && m.shareId === id && m.userId === user)) return;
      return act(async valid => {
        await api.remove(id);
        if (valid()) set({ notice: 'Pin deleted.', markers: state.markers.filter(m => m.shareId !== id) });
      });
    },
  };
}
