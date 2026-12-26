import type { AuthContextValue } from '../../shared/auth/authContext.ts';
import { BRAND_NAME } from '../../shared/brand.ts';

export type Point = { lat: number; lng: number };
export type Rules = {
  locationEnabled: boolean;
  maxLiveShareDurationMinutes: number;
  minSecondsBetweenUpdates: number;
};
export type Share = {
  id: string; groupId: string; type: 'LIVE' | 'PIN'; expiresAt: string | null;
};
export type Marker = Point & Pick<Share, 'type' | 'expiresAt'> & {
  shareId: string; userId: string; name: string; label: string | null;
};

export function validPoint(p: Point, live = false) {
  return Number.isFinite(p.lat) && Math.abs(p.lat) <= (live ? 85.05112878 : 90)
    && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
}

export function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0;
}

export function current(item: Pick<Share, 'type' | 'expiresAt'>, now = Date.now()) {
  return item.type === 'PIN' || (item.type === 'LIVE' && Date.parse(item.expiresAt ?? '') > now);
}

const UNAVAILABLE = 'Location service is unavailable. Try again later.';

export class MapError extends Error {
  status: number;
  constructor(status: number) {
    const messages: Record<number, string> = {
      0: `Cannot reach the ${BRAND_NAME} gateway. Check your connection and retry.`,
      401: 'Sign in again to use the map.',
      403: 'You no longer have access to this map.',
      404: 'The map or sharing session is unavailable.',
      409: 'You already have a live share in this chat.',
      410: 'This sharing session ended.',
      422: 'Location rules have changed. Check the allowed duration or try again.',
      502: UNAVAILABLE,
      503: UNAVAILABLE,
      504: UNAVAILABLE,
    };
    super(messages[status] ?? 'Could not complete the location request.');
    this.status = status;
  }
}

export function locationApi(group: string, send: AuthContextValue['authorizedFetch']) {
  const base = '/groups/' + encodeURIComponent(group) + '/location';
  async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(15000);
    const response = await send(path, {
      method, cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: body === undefined ? undefined : JSON.stringify(body),
    }).catch(() => { throw new MapError(0); });
    if (!response.ok) throw new MapError(response.status);
    return response.status === 204 ? undefined as T : response.json();
  }
  return {
    async snapshot(signal: AbortSignal) {
      const [markers, shares, rules] = await Promise.all([
        request<Marker[]>(base, 'GET', undefined, signal),
        request<Share[]>('/location/shares/me', 'GET', undefined, signal),
        request<Rules>('/location/rules/effective', 'GET', undefined, signal),
      ]);
      if (!rules.locationEnabled || !positive(rules.maxLiveShareDurationMinutes)
          || !positive(rules.minSecondsBetweenUpdates)) throw new MapError(422);
      return {
        rules,
        markers: markers.filter(m => m.shareId && m.userId && typeof m.name === 'string' && validPoint(m) && current(m)),
        live: shares.find(s => s.groupId === group && s.type === 'LIVE' && current(s)),
      };
    },
    start(durationMinutes: number, max: number) {
      if (!positive(durationMinutes) || durationMinutes > max) throw new MapError(422);
      return request<Share>(base + '/shares', 'POST', { durationMinutes });
    },
    stop: (id: string) => request<void>('/location/shares/' + encodeURIComponent(id), 'DELETE'),
    position(id: string, p: Point, signal: AbortSignal) {
      if (!validPoint(p, true)) throw new MapError(400);
      return request<{ accepted: boolean }>('/location/shares/' + encodeURIComponent(id) + '/position',
        'PUT', { lat: p.lat, lng: p.lng }, signal);
    },
    pin(p: Point, label: string) {
      if (!validPoint(p) || label.trim().length > 255) throw new MapError(400);
      return request<Share>(base + '/pins', 'POST', { lat: p.lat, lng: p.lng, label: label.trim() || null });
    },
    remove: (id: string) => request<void>('/location/pins/' + encodeURIComponent(id), 'DELETE'),
  };
}
export type LocationApi = ReturnType<typeof locationApi>;
