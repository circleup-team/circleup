import { current, validPoint, type Marker, type Point } from './api.ts';

export function feed(base: string, group: string, token: string, onOpen: () => void,
    onEvent: (event: Update) => void, offline: () => void) {
  const url = new URL('/ws/location', base);
  if (url.protocol !== 'https:') throw new Error('HTTPS required');
  url.protocol = 'wss:';
  url.searchParams.set('groupId', group);
  let socket: WebSocket | undefined;
  let stopped = false;
  let attempts = 0;
  let timer: ReturnType<typeof setTimeout>;
  function disconnected() {
    if (stopped) return;
    offline();
    if (attempts < 5) timer = setTimeout(connect, 1000 * 2 ** attempts++);
  }
  function connect() {
    if (stopped) return;
    try {
      socket = new WebSocket(url, ['bearer', token]);
    } catch {
      disconnected();
      return;
    }
    const active = socket;
    active.onopen = () => {
      if (!stopped && socket === active) onOpen();
    };
    active.onmessage = message => {
      if (stopped || active !== socket) return;
      let e: Update;
      try { e = JSON.parse(message.data); } catch { return; }
      if (e?.groupId !== group || !e.userId || !e.shareId) return;
      if (e.type === 'SHARE_ENDED' || (e.type === 'POSITION' && validPoint(e, true))) onEvent(e);
    };
    active.onclose = () => {
      if (active !== socket) return;
      socket = undefined;
      disconnected();
    };
  }
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    socket?.close();
    socket = undefined;
  };
}

export type Update = Point & { groupId: string; userId: string; shareId: string; type: 'POSITION' | 'SHARE_ENDED' };

// An unknown position is never enough to reveal a member. Fetch an authorized snapshot first.
export function applyEvent(markers: Marker[], e: Update) {
  return markers.filter(m => current(m)).flatMap(m => {
    if (m.shareId !== e.shareId || m.userId !== e.userId) return [m];
    if (e.type === 'SHARE_ENDED') return [];
    return m.type === 'LIVE' ? [{ ...m, lat: e.lat, lng: e.lng }] : [m];
  });
}

export function tracker() {
  let cancel: (() => void) | undefined;
  return {
    stop() { cancel?.(); },
    start(geo: Geolocation, expires: number, interval: number,
      publish: (point: Point, signal: AbortSignal) => Promise<void>, ended: (reason: string) => void) {
      if (cancel || expires <= Date.now()) return false;
      const controller = new AbortController();
      const { signal } = controller;
      let watch: number | undefined;
      let timer: ReturnType<typeof setTimeout>;
      let pending: Point | undefined;
      let sending = false;
      let next = 0;
      cancel = () => {
        cancel = undefined;
        controller.abort();
        clearTimeout(timer);
        clearInterval(expiry);
        if (watch !== undefined) geo.clearWatch(watch);
        pending = undefined;
      };
      function finish(reason: string) {
        if (signal.aborted) return;
        cancel?.();
        ended(reason);
      }
      const expiry = setInterval(() => {
        if (Date.now() >= expires) finish('Sharing expired.');
      }, 1000);
      async function flush() {
        if (!pending || sending || signal.aborted) return;
        if (Date.now() >= expires) return finish('Sharing expired.');
        clearTimeout(timer);
        if (Date.now() < next) {
          timer = setTimeout(flush, Math.min(next - Date.now(), 2147483647));
          return;
        }
        sending = true;
        const point = pending;
        pending = undefined;
        try {
          await publish(point, signal);
          next = Date.now() + interval * 1000;
        } catch {
          finish('Location updates stopped. Check your access and connection.');
        } finally {
          sending = false;
          if (pending && !signal.aborted) void flush();
        }
      }
      try {
        watch = geo.watchPosition(({ coords }) => {
          if (signal.aborted) return;
          pending = { lat: coords.latitude, lng: coords.longitude };
          if (!validPoint(pending, true)) return finish('This position is outside the supported live map.');
          void flush();
        }, error => finish(error.code === 1 ? 'Location permission denied. Allow it in browser settings to share.'
          : error.code === 3 ? 'Location request timed out.' : 'Your position is unavailable.'),
        { maximumAge: 0, timeout: 20000 });
        if (signal.aborted) geo.clearWatch(watch);
      } catch {
        finish('Browser location is unavailable.');
      }
      return !signal.aborted;
    },
  };
}
