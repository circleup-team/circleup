import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Icon } from '../../../components/ui/index.ts';
import type { Marker } from '../../location/api.ts';
import { buildGoogleMapsDirectionsUrl, splitPinLabel } from '../../location/placeSearch.ts';
import {
  refreshGroupLocations,
  subscribeGroupLocations,
  type GroupLocationState,
} from './locationCardStore.ts';
import { MessageMeta } from './MessageMeta.tsx';
import { PreviewCard } from './PreviewCard.tsx';
import type { CardHost, MessageCardProps } from './types.ts';

const NEW_CARD_RETRY_MS = 60_000;

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!,
  );
}

function formatUpdated(updatedAt: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (seconds < 10) return 'updated just now';
  if (seconds < 60) return `updated ${seconds}s ago`;
  const mins = Math.floor(seconds / 60);
  if (mins === 1) return 'updated 1 minute ago';
  return `updated ${mins} minutes ago`;
}

function remainingMinutes(expiresAt: string | null, now: number): number {
  if (!expiresAt) return 0;
  const ms = Date.parse(expiresAt) - now;
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / 60_000));
}

function pinIcon(L: typeof Leaflet, marker: Marker): Leaflet.DivIcon {
  if (marker.type === 'LIVE') {
    const label = escapeHtml(initials(marker.name || 'You'));
    return L.divIcon({
      className: 'cu-chat-location-pin-wrap cu-chat-location-pin-avatar-wrap',
      html: `<span class="cu-chat-location-avatar-pin" aria-hidden="true"><span class="cu-chat-location-avatar-circle">${label}</span><span class="cu-chat-location-avatar-dot"></span></span>`,
      iconSize: [44, 54],
      iconAnchor: [22, 50],
    });
  }
  return L.divIcon({
    className: 'cu-chat-location-pin-wrap',
    html: '<span class="cu-chat-location-pin" aria-hidden="true"></span>',
    iconSize: [34, 42],
    iconAnchor: [17, 38],
  });
}

function MiniMap({ marker }: { marker: Marker }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | undefined>(undefined);
  const pinRef = useRef<Leaflet.Marker | undefined>(undefined);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    void import('leaflet')
      .then((L) => {
        if (disposed) return;
        map = L.map(node, {
          center: [marker.lat, marker.lng],
          zoom: 15,
          zoomControl: false,
          dragging: false,
          scrollWheelZoom: false,
          doubleClickZoom: false,
          boxZoom: false,
          keyboard: false,
          touchZoom: false,
          attributionControl: false,
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
        })
          .on('tileerror', () => {
            if (!disposed) setTilesFailed(true);
          })
          .addTo(map);
        pinRef.current = L.marker([marker.lat, marker.lng], {
          icon: pinIcon(L, marker),
          interactive: false,
          keyboard: false,
        }).addTo(map);
        mapRef.current = map;
      })
      .catch(() => {
        if (!disposed) setTilesFailed(true);
      });
    return () => {
      disposed = true;
      pinRef.current = undefined;
      mapRef.current = undefined;
      map?.remove();
    };
    // Initialize the mini map once per card; subsequent updates move the existing pin and center.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const pin = pinRef.current;
    if (!map || !pin) return;
    pin.setLatLng([marker.lat, marker.lng]);
    map.setView([marker.lat, marker.lng], map.getZoom(), { animate: false });
  }, [marker.lat, marker.lng]);

  return (
    <div className="cu-chat-location-map-frame">
      <div className="cu-chat-location-map" ref={hostRef} aria-hidden="true" />
      {tilesFailed && (
        <div className="cu-chat-location-map-fallback">
          <Icon name="pin" size={28} />
          <span>Location</span>
        </div>
      )}
    </div>
  );
}

/**
 * Location message bubble:
 * - Current / pinned location: clean rounded map preview with centered white pin and overlaid time/ticks.
 * - Live location: map preview with initials avatar pin + "Live Location" / "updated just now" footer & countdown ring.
 */
export function LocationCard(props: MessageCardProps) {
  const { message, host } = props;
  if (!host || !message.referenceId) return <PreviewCard {...props} icon="pin" label="Location" />;
  return <LoadedLocationCard {...props} host={host} shareId={message.referenceId} />;
}

function LoadedLocationCard(props: MessageCardProps & { host: CardHost; shareId: string }) {
  const { message, host, shareId } = props;
  const [state, setState] = useState<GroupLocationState>({ status: 'loading', markers: [] });
  const [updatedAt, setUpdatedAt] = useState<number>(() => Date.now());
  const [now, setNow] = useState<number>(() => Date.now());
  const prevCoordsRef = useRef<string>('');

  useEffect(() => {
    return subscribeGroupLocations(message.groupId, host, setState);
  }, [message.groupId, host.authorizedFetch, host.apiBaseUrl, host.accessToken]);

  const marker = state.markers.find((m) => m.shareId === shareId) ?? null;

  useEffect(() => {
    if (!marker) return;
    const nextKey = `${marker.lat.toFixed(6)},${marker.lng.toFixed(6)}`;
    if (prevCoordsRef.current !== nextKey) {
      prevCoordsRef.current = nextKey;
      setUpdatedAt(Date.now());
    }
  }, [marker]);

  useEffect(() => {
    if (!marker || marker.type !== 'LIVE') return;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [marker]);

  // For a freshly posted live share, the card can arrive before the first GPS fix reaches Redis.
  useEffect(() => {
    if (marker || state.status === 'loading') return;
    const ageMs = Date.now() - Date.parse(message.createdAt);
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > NEW_CARD_RETRY_MS) return;
    const timers = [1500, 3500, 7500].map((delay) =>
      setTimeout(() => refreshGroupLocations(message.groupId), delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [marker, state.status, message.createdAt, message.groupId]);

  const ended = state.status === 'loaded' && !marker && Date.now() - Date.parse(message.createdAt) > 15_000;
  return <LocationCardView {...props} marker={marker} ended={ended} updatedAt={updatedAt} now={now} />;
}

export function LocationCardView({
  message,
  own,
  read,
  marker,
  ended = false,
  updatedAt,
  now,
}: MessageCardProps & { marker: Marker | null; ended?: boolean; updatedAt?: number; now?: number }) {
  if (!marker) {
    return (
      <div className="cu-chat-location-wrap">
        <div className="cu-chat-card">
          <span className="cu-chat-card-icon">
            <Icon name="pin" size={22} />
          </span>
          <div className="cu-chat-card-text">
            <strong>Location</strong>
            <span>{message.body}</span>
            {ended && <span className="cu-chat-location-status">Sharing ended</span>}
          </div>
          <MessageMeta message={message} own={own} read={read} className="cu-chat-card-meta" />
        </div>
      </div>
    );
  }

  const isLive = marker.type === 'LIVE';
  const directionsUrl = buildGoogleMapsDirectionsUrl(marker);
  const clockNow = now ?? Date.now();
  const minsLeft = remainingMinutes(marker.expiresAt, clockNow);
  const updatedText = formatUpdated(updatedAt ?? clockNow, clockNow);

  if (isLive) {
    const liveContent = (
      <>
        <MiniMap marker={marker} />
        <div className="cu-chat-location-live-footer">
          <div className="cu-chat-location-live-copy">
            <strong>Live Location</strong>
            <span>{updatedText}</span>
          </div>
          <span className="cu-chat-location-ring" aria-label={`${minsLeft} minutes remaining`}>
            {minsLeft > 0 ? minsLeft : '•'}
          </span>
        </div>
      </>
    );
    return (
      <div className="cu-chat-location-wrap cu-chat-location-map-only cu-chat-location-has-map cu-chat-location-live-card">
        {directionsUrl ? (
          <a
            href={directionsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="cu-chat-location-map-btn"
            aria-label="Navigate to live location in Google Maps"
          >
            {liveContent}
          </a>
        ) : (
          <div className="cu-chat-location-map-btn">{liveContent}</div>
        )}
      </div>
    );
  }

  const placeLabel = marker.label?.trim() ? splitPinLabel(marker.label) : null;
  const pinContent = placeLabel ? (
    <>
      <MiniMap marker={marker} />
      <div className="cu-chat-location-place-footer">
        <div className="cu-chat-location-place-copy">
          <strong>{placeLabel.title}</strong>
          {placeLabel.subtitle && <span>{placeLabel.subtitle}</span>}
        </div>
        <MessageMeta message={message} own={own} read={read} />
      </div>
    </>
  ) : (
    <>
      <MiniMap marker={marker} />
      <span className="cu-chat-location-overlay-meta">
        <MessageMeta message={message} own={own} read={read} />
      </span>
    </>
  );

  return (
    <div className="cu-chat-location-wrap cu-chat-location-map-only cu-chat-location-has-map">
      {directionsUrl ? (
        <a
          href={directionsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="cu-chat-location-map-btn"
          aria-label={placeLabel ? `Navigate to ${placeLabel.title} in Google Maps` : 'Navigate to location in Google Maps'}
        >
          {pinContent}
        </a>
      ) : (
        <div className="cu-chat-location-map-btn">{pinContent}</div>
      )}
    </div>
  );
}
