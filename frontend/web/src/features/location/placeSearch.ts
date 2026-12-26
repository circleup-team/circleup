import { validPoint, type Point } from './api.ts';

export interface PlaceResult {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface PhotonFeature {
  type?: string;
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    locality?: string;
    district?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
  };
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

interface PhotonResponse {
  features?: unknown;
}

const PHOTON_SEARCH_URL = 'https://photon.komoot.io/api/';
const MAX_PIN_LABEL = 255;

function cleanPart(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function buildAddress(props: NonNullable<PhotonFeature['properties']>, name: string): string {
  const streetLine = [cleanPart(props.housenumber), cleanPart(props.street)].filter(Boolean).join(' ');
  const candidates = [
    streetLine,
    cleanPart(props.locality) || cleanPart(props.district),
    cleanPart(props.city) || cleanPart(props.county),
    cleanPart(props.state),
    cleanPart(props.country),
  ];
  const seen = new Set<string>([name.toLowerCase()]);
  const parts: string[] = [];
  for (const raw of candidates) {
    if (!raw) continue;
    for (const segment of raw.split(',')) {
      const trimmed = segment.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      parts.push(trimmed);
    }
  }
  return parts.join(', ');
}

function parsePhotonFeatures(data: PhotonResponse): PlaceResult[] {
  if (!data || !Array.isArray(data.features)) {
    throw new Error('Could not search places right now. Try again shortly.');
  }
  const results: PlaceResult[] = [];
  const seen = new Set<string>();
  for (const raw of data.features as PhotonFeature[]) {
    if (!raw || raw.geometry?.type !== 'Point' || !Array.isArray(raw.geometry.coordinates)) continue;
    const [lng, lat] = raw.geometry.coordinates;
    if (typeof lat !== 'number' || typeof lng !== 'number' || !validPoint({ lat, lng })) continue;

    const props = raw.properties ?? {};
    const name =
      cleanPart(props.name) ||
      cleanPart(props.street) ||
      cleanPart(props.city) ||
      cleanPart(props.county) ||
      cleanPart(props.state) ||
      cleanPart(props.country);
    if (!name) continue;

    const address = buildAddress(props, name);
    const dedupeKey = `${name.toLowerCase()}|${lat.toFixed(4)}|${lng.toFixed(4)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const id =
      props.osm_type && typeof props.osm_id === 'number'
        ? `${props.osm_type}:${props.osm_id}`
        : dedupeKey;

    results.push({ id, name, address, lat, lng });
  }
  return results;
}

/**
 * Searches OpenStreetMap places via Photon (CORS-enabled, no API key required).
 * Optionally biases results near the user's current coordinates when available.
 */
export async function searchPlaces(
  query: string,
  options: {
    near?: Point | null;
    limit?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const limit = Math.min(8, Math.max(1, Math.trunc(options.limit ?? 6)));
  const url = new URL(PHOTON_SEARCH_URL);
  url.searchParams.set('q', trimmed);
  url.searchParams.set('limit', String(limit));
  if (options.near && validPoint(options.near)) {
    url.searchParams.set('lat', options.near.lat.toFixed(5));
    url.searchParams.set('lon', options.near.lng.toFixed(5));
  }

  const timeout = AbortSignal.timeout(8000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const doFetch = options.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await doFetch(url.toString(), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new Error('Could not search places right now. Check your connection and try again.');
  }

  if (!response.ok) {
    throw new Error('Place search is temporarily unavailable. Try again shortly.');
  }

  let data: PhotonResponse;
  try {
    data = (await response.json()) as PhotonResponse;
  } catch {
    throw new Error('Could not read place search results. Try again shortly.');
  }

  return parsePhotonFeatures(data);
}

/** Formats a selected place into a safe pin label within the backend's 255-character limit. */
export function formatPinLabel(place: Pick<PlaceResult, 'name' | 'address'>): string {
  const name = place.name.trim();
  const address = place.address.trim();
  const full = address ? `${name}, ${address}` : name;
  if (full.length <= MAX_PIN_LABEL) return full;
  return `${full.slice(0, MAX_PIN_LABEL - 1).trimEnd()}…`;
}

/** Splits a stored pin label into a primary place title and optional secondary address line. */
export function splitPinLabel(label: string): { title: string; subtitle: string } {
  const trimmed = label.trim();
  const comma = trimmed.indexOf(',');
  if (comma === -1) return { title: trimmed, subtitle: '' };
  return {
    title: trimmed.slice(0, comma).trim(),
    subtitle: trimmed.slice(comma + 1).trim(),
  };
}

/** Builds a Google Maps directions link that navigates from the user's location to {@code point}. */
export function buildGoogleMapsDirectionsUrl(point: Point): string | null {
  if (!validPoint(point)) return null;
  const destination = `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`;
}
