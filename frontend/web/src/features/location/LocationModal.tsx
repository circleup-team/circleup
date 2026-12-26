import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Icon } from '../../components/ui/index.ts';
import { useAuth } from '../../shared/auth/index.ts';
import { current, locationApi, validPoint, type Point } from './api.ts';
import { PlaceSearchBox } from './PlaceSearchBox.tsx';
import { formatPinLabel, type PlaceResult } from './placeSearch.ts';
import {
  refreshLiveShare,
  startLiveShare,
  stopLiveShare,
  subscribeLiveShare,
  type ActiveShareState,
} from './liveShareManager.ts';
import './location.css';

type SelfFix = Point & { accuracy?: number };
type Mode = 'current' | 'live';

const DURATION_OPTIONS = [
  { minutes: 15, label: '15 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 480, label: '8 hours' },
];

export interface LocationModalProps {
  open: boolean;
  groupId: string;
  onClose: () => void;
  onSent?: () => void;
}

function formatRemaining(expiresAt: string | null): string {
  if (!expiresAt) return '';
  const seconds = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}m ${secs}s left`;
}

/**
 * Telegram-style location sheet opened from Chat ("Attach -> Location").
 * Lets the user send their current location (or drag the map via "Set Location on Map")
 * or share their live location with the group, with no manual lat/lng inputs.
 */
export function LocationModal({ open, groupId, onClose, onSent }: LocationModalProps) {
  const { user, authorizedFetch } = useAuth();
  if (!open || !user) return null;
  return (
    <LocationSheet
      key={`${user.id}/${groupId}`}
      groupId={groupId}
      userId={user.id}
      authorizedFetch={authorizedFetch}
      onClose={onClose}
      onSent={onSent}
    />
  );
}

/**
 * The same window for choosing a place without sending it: no live location, and "Set place"
 * hands over the point, with the name of the place if it was found by searching.
 */
export function PlacePickerModal({ point, onPick, onClose }: {
  point: Point | null;
  onPick: (point: Point, name: string) => void;
  onClose: () => void;
}) {
  const { user, authorizedFetch } = useAuth();
  if (!user) return null;
  return createPortal(
    <LocationSheet
      groupId=""
      userId={user.id}
      authorizedFetch={authorizedFetch}
      onClose={onClose}
      onPick={onPick}
      initialPoint={point}
    />,
    document.body,
  );
}

/**
 * Slim Telegram-style top bar shown in chat while the signed-in user is sharing live location.
 */
export function LiveShareBar({ groupId, onOpen }: { groupId: string; onOpen: () => void }) {
  const { user, authorizedFetch } = useAuth();
  const api = useMemo(() => locationApi(groupId, authorizedFetch), [groupId, authorizedFetch]);
  const [state, setState] = useState<ActiveShareState>({ tracking: false, busy: false, error: '' });
  const [, tick] = useState(0);

  useEffect(() => {
    if (!user) return;
    return subscribeLiveShare(user.id, groupId, api, setState);
  }, [user, groupId, api]);

  const active = state.share && current(state.share) ? state.share : undefined;
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);

  if (!user || !active) return null;
  return (
    <div className="cu-chat-live-bar" role="status">
      <span className="cu-chat-live-signal" aria-hidden="true">
        <span className="cu-loc-sharing-dot" />
      </span>
      <button
        type="button"
        className="cu-chat-live-bar-text"
        onClick={onOpen}
      >
        <strong>Live Location</strong>
        <span>You · {formatRemaining(active.expiresAt)}</span>
      </button>
      <button
        type="button"
        className="cu-chat-live-close"
        aria-label="Stop sharing live location"
        disabled={state.busy}
        onClick={() => void stopLiveShare(user.id, groupId, api)}
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}

function LocationSheet({
  groupId,
  userId,
  authorizedFetch,
  onClose,
  onSent,
  onPick,
  initialPoint = null,
}: {
  groupId: string;
  userId: string;
  authorizedFetch: (path: string, init?: RequestInit) => Promise<Response>;
  onClose: () => void;
  onSent?: () => void;
  onPick?: (point: Point, name: string) => void;
  initialPoint?: Point | null;
}) {
  const picking = onPick !== undefined;
  const [firstPoint] = useState(initialPoint);
  const api = useMemo(() => locationApi(groupId, authorizedFetch), [groupId, authorizedFetch]);
  const mapHostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | undefined>(undefined);
  const accuracyCircleRef = useRef<Leaflet.Circle | undefined>(undefined);
  const centeredOnSelfRef = useRef(false);

  const [mapReady, setMapReady] = useState(false);

  const [shareState, setShareState] = useState<ActiveShareState>({ tracking: false, busy: false, error: '' });
  const [selfFix, setSelfFix] = useState<SelfFix | null>(null);
  const [pickedPoint, setPickedPoint] = useState<Point | null>(initialPoint);
  const [selectedPlace, setSelectedPlace] = useState<PlaceResult | null>(null);
  const [pickingOnMap, setPickingOnMap] = useState(false);
  const [mode, setMode] = useState<Mode>('current');
  const [duration, setDuration] = useState(15);
  const [locating, setLocating] = useState(true);
  const [geoError, setGeoError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);
  const [, tick] = useState(0);

  const activeLive = shareState.share && current(shareState.share) ? shareState.share : undefined;
  const maxMinutes = shareState.rules?.maxLiveShareDurationMinutes ?? 480;
  const allowedDurations = DURATION_OPTIONS.filter((opt) => opt.minutes <= maxMinutes);
  const chosenPoint = pickedPoint ?? (selfFix ? { lat: selfFix.lat, lng: selfFix.lng } : null);
  const effectiveDuration = allowedDurations.some((d) => d.minutes === duration)
    ? duration
    : (allowedDurations[0]?.minutes ?? Math.min(15, maxMinutes));

  useEffect(() => {
    if (picking) return;
    const unsub = subscribeLiveShare(userId, groupId, api, setShareState);
    void refreshLiveShare(userId, groupId, api);
    return unsub;
  }, [picking, userId, groupId, api]);

  useEffect(() => {
    if (!activeLive) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [activeLive]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // A dialog below listens on the window and stays open.
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  useEffect(() => {
    const node = mapHostRef.current;
    if (!node) return;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    void import('leaflet')
      .then((L) => {
        if (disposed) return;
        map = L.map(node, {
          center: firstPoint ?? [20.5937, 78.9629],
          zoom: firstPoint ? 16 : 4,
          zoomControl: false,
          attributionControl: false,
          dragging: false,
          scrollWheelZoom: false,
          doubleClickZoom: false,
          boxZoom: false,
          touchZoom: false,
          keyboard: false,
        });
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
        })
          .on('tileerror', () => {
            if (!disposed) setTilesFailed(true);
          })
          .addTo(map);
        map.on('moveend', () => {
          if (disposed || !map || !map.dragging.enabled()) return;
          const center = map.getCenter().wrap();
          setSelectedPlace(null);
          setPickedPoint({ lat: center.lat, lng: center.lng });
          setMode('current');
        });
        map.on('click', (event) => {
          if (disposed || !map || !map.dragging.enabled()) return;
          const p = event.latlng.wrap();
          map.setView([p.lat, p.lng], map.getZoom(), { animate: true });
          setSelectedPlace(null);
          setPickedPoint({ lat: p.lat, lng: p.lng });
          setMode('current');
        });
        mapRef.current = map;
        setMapReady(true);
      })
      .catch(() => {
        if (!disposed) setTilesFailed(true);
      });
    return () => {
      disposed = true;
      accuracyCircleRef.current = undefined;
      mapRef.current = undefined;
      setMapReady(false);
      map?.remove();
    };
  }, [firstPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (pickingOnMap) {
      map.dragging.enable();
      map.scrollWheelZoom.enable();
      map.doubleClickZoom.enable();
      map.touchZoom.enable();
      map.boxZoom.enable();
      map.keyboard.enable();
    } else {
      map.dragging.disable();
      map.scrollWheelZoom.disable();
      map.doubleClickZoom.disable();
      map.touchZoom.disable();
      map.boxZoom.disable();
      map.keyboard.disable();
    }
  }, [pickingOnMap]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      setLocating(false);
      setGeoError('Use HTTPS or localhost to detect your location.');
      return;
    }
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked */ }
    if (!geo) {
      setLocating(false);
      setGeoError('Geolocation is unavailable in this browser.');
      return;
    }
    let cancelled = false;
    const onPos = ({ coords }: GeolocationPosition) => {
      if (cancelled) return;
      const fix: SelfFix = {
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: Number.isFinite(coords.accuracy) && coords.accuracy > 0 ? Math.round(coords.accuracy) : undefined,
      };
      setSelfFix(fix);
      setLocating(false);
      setGeoError('');
    };
    const onErr = (err: GeolocationPositionError, retried: boolean) => {
      if (cancelled) return;
      if (err.code === 1) {
        setLocating(false);
        setGeoError('Allow location access in your browser, or click Set Location on Map.');
        return;
      }
      if (!retried) {
        geo.getCurrentPosition(onPos, (e) => onErr(e, true), {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
        return;
      }
      setLocating(false);
      setGeoError('Could not detect your location. Click Set Location on Map to pick a spot.');
    };
    geo.getCurrentPosition(onPos, (e) => onErr(e, false), {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 15000,
    });
    return () => { cancelled = true; };
  }, []);

  // Center the map as soon as BOTH Leaflet and the user's coordinates are ready (fixes zoom-out race).
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || !selfFix) return;
    if (!centeredOnSelfRef.current && !pickedPoint) {
      centeredOnSelfRef.current = true;
      map.invalidateSize({ animate: false });
      map.setView([selfFix.lat, selfFix.lng], 16, { animate: false });
    }
    let cancelled = false;
    void import('leaflet').then((L) => {
      if (cancelled || !mapRef.current) return;
      if (selfFix.accuracy && selfFix.accuracy <= 3000) {
        if (accuracyCircleRef.current) {
          accuracyCircleRef.current.setLatLng([selfFix.lat, selfFix.lng]).setRadius(selfFix.accuracy);
        } else {
          accuracyCircleRef.current = L.circle([selfFix.lat, selfFix.lng], {
            radius: selfFix.accuracy,
            color: '#7c7ff5',
            weight: 1,
            opacity: 0.4,
            fillColor: '#7c7ff5',
            fillOpacity: 0.16,
            interactive: false,
          }).addTo(mapRef.current);
        }
      }
    });
    return () => { cancelled = true; };
  }, [mapReady, selfFix, pickedPoint]);

  function handleSelectPlace(place: PlaceResult) {
    setSelectedPlace(place);
    setPickedPoint({ lat: place.lat, lng: place.lng });
    setPickingOnMap(false);
    setMode('current');
    setGeoError('');
    if (mapRef.current) {
      mapRef.current.invalidateSize({ animate: false });
      mapRef.current.setView([place.lat, place.lng], 16, { animate: true });
    }
  }

  function resetToCurrentLocation() {
    setSelectedPlace(null);
    setPickedPoint(null);
    setPickingOnMap(false);
    setMode('current');
    if (selfFix && mapRef.current) {
      mapRef.current.setView([selfFix.lat, selfFix.lng], 16, { animate: true });
    }
  }

  function togglePickOnMap() {
    if (pickingOnMap) {
      resetToCurrentLocation();
    } else {
      setSelectedPlace(null);
      setPickingOnMap(true);
      setMode('current');
      if (mapRef.current) {
        const center = mapRef.current.getCenter().wrap();
        setPickedPoint({ lat: center.lat, lng: center.lng });
      }
    }
  }

  async function submit() {
    if (submitting || shareState.busy) return;
    setGeoError('');
    if (mode === 'live') {
      if (activeLive) {
        onSent?.();
        onClose();
        return;
      }
      setSubmitting(true);
      const started = await startLiveShare(userId, groupId, api, effectiveDuration, chosenPoint ?? undefined);
      setSubmitting(false);
      if (started) {
        onSent?.();
        onClose();
      }
      return;
    }
    if (!chosenPoint || !validPoint(chosenPoint)) {
      setGeoError('Wait for your location or use Set Location on Map.');
      return;
    }
    if (onPick) {
      onPick(chosenPoint, selectedPlace ? formatPinLabel(selectedPlace) : '');
      onClose();
      return;
    }
    setSubmitting(true);
    try {
      await api.pin(chosenPoint, selectedPlace ? formatPinLabel(selectedPlace) : '');
      onSent?.();
      onClose();
    } catch (err) {
      setGeoError(err instanceof Error ? err.message : 'Could not send location.');
    } finally {
      setSubmitting(false);
    }
  }

  async function stopActive() {
    await stopLiveShare(userId, groupId, api);
  }

  const busy = submitting || shareState.busy;
  const accuracyLabel = pickedPoint && !selectedPlace
    ? 'Selected on map'
    : locating
      ? 'Finding your location…'
      : selfFix?.accuracy
        ? `Accurate to ${selfFix.accuracy} meters`
        : selfFix
          ? 'Current location ready'
          : 'Search above or tap Set Location on Map';

  return (
    <div
      className="cu-loc-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="cu-loc-modal" role="dialog" aria-modal="true" aria-labelledby="cu-loc-title">
        <div className="cu-loc-modal-body">
          <h2 id="cu-loc-title" className="cu-loc-title">{picking ? 'Event place' : 'Location'}</h2>

          <PlaceSearchBox
            near={selfFix}
            variant="modal"
            disabled={busy}
            onSelect={handleSelectPlace}
            onClear={() => {
              if (selectedPlace) resetToCurrentLocation();
            }}
          />

          <div className={pickingOnMap ? 'cu-loc-map-box cu-loc-map-picking' : 'cu-loc-map-box'}>
            <div className="cu-loc-map" ref={mapHostRef} aria-label="Location preview map" />
            {tilesFailed && (
              <div className="cu-loc-map-fallback">
                <Icon name="pin" size={28} />
                <span>Map preview unavailable</span>
              </div>
            )}
            <span className="cu-loc-center-pin" aria-hidden="true">
              <span className="cu-loc-center-pin-halo" />
              <span className="cu-loc-center-pin-drop" />
            </span>
            <button
              type="button"
              className="cu-loc-set-btn"
              onClick={togglePickOnMap}
            >
              {pickingOnMap ? 'Use My Current Location' : 'Set Location on Map'}
            </button>
          </div>

          {activeLive && (
            <div className="cu-loc-sharing-banner" role="status">
              <span className="cu-loc-sharing-dot" aria-hidden="true" />
              <div className="cu-loc-sharing-text">
                <strong>Location</strong>
                <span>I&apos;m sharing · {formatRemaining(activeLive.expiresAt)}</span>
              </div>
              <button type="button" className="cu-loc-stop-btn" disabled={busy} onClick={() => void stopActive()}>
                Stop
              </button>
            </div>
          )}

          <div className="cu-loc-options">
            {selectedPlace && (
              <button
                type="button"
                className={mode === 'current' ? 'cu-loc-option cu-loc-option-selected' : 'cu-loc-option'}
                onClick={() => setMode('current')}
                aria-pressed={mode === 'current'}
              >
                <span className="cu-loc-option-icon cu-loc-option-icon-place" aria-hidden="true">
                  <Icon name="pin" size={19} />
                  {mode === 'current' && <span className="cu-loc-option-check"><Icon name="check" size={11} /></span>}
                </span>
                <span className="cu-loc-option-text">
                  <strong>{selectedPlace.name}</strong>
                  <span>{selectedPlace.address || 'Selected place'}</span>
                </span>
              </button>
            )}

            <button
              type="button"
              className={mode === 'current' && !selectedPlace ? 'cu-loc-option cu-loc-option-selected' : 'cu-loc-option'}
              onClick={resetToCurrentLocation}
              aria-pressed={mode === 'current' && !selectedPlace}
            >
              <span className="cu-loc-option-icon" aria-hidden="true">
                <span className="cu-loc-crosshair" />
                {mode === 'current' && !selectedPlace && <span className="cu-loc-option-check"><Icon name="check" size={11} /></span>}
              </span>
              <span className="cu-loc-option-text">
                <strong>{picking ? 'Use My Current Location' : 'Send My Current Location'}</strong>
                <span>{accuracyLabel}</span>
              </span>
            </button>

            {!picking && <button
              type="button"
              className={mode === 'live' ? 'cu-loc-option cu-loc-option-selected' : 'cu-loc-option'}
              onClick={() => setMode('live')}
              aria-pressed={mode === 'live'}
            >
              <span className="cu-loc-option-icon cu-loc-option-icon-live" aria-hidden="true">
                <Icon name="pin" size={19} />
                {mode === 'live' && <span className="cu-loc-option-check"><Icon name="check" size={11} /></span>}
              </span>
              <span className="cu-loc-option-text">
                <strong>{activeLive ? 'I\'m sharing live location' : 'Share My Live Location'}</strong>
                <span>{activeLive ? formatRemaining(activeLive.expiresAt) : 'Update your location live in chat'}</span>
              </span>
            </button>}

            {mode === 'live' && !activeLive && (
              <div className="cu-loc-durations" role="group" aria-label="Live sharing duration">
                {(allowedDurations.length ? allowedDurations : [{ minutes: effectiveDuration, label: `${effectiveDuration} min` }]).map((opt) => (
                  <button
                    key={opt.minutes}
                    type="button"
                    className={effectiveDuration === opt.minutes ? 'cu-loc-chip cu-loc-chip-active' : 'cu-loc-chip'}
                    onClick={() => setDuration(opt.minutes)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {(geoError || shareState.error) && (
            <p className="cu-loc-error" role="alert">{geoError || shareState.error}</p>
          )}
        </div>

        <div className="cu-loc-footer">
          <button
            type="button"
            className="cu-loc-btn cu-loc-btn-send"
            disabled={busy || (mode === 'current' && !chosenPoint)}
            onClick={() => void submit()}
          >
            {picking ? 'Set place' : busy ? 'Sending…' : mode === 'live' ? (activeLive ? 'Done' : 'Share') : 'Send'}
          </button>
          <button
            type="button"
            className="cu-loc-btn cu-loc-btn-cancel"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
