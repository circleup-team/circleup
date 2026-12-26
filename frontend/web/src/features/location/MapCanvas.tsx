import { useEffect, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Button } from '../../components/ui/index.ts';
import type { Marker, Point } from './api.ts';
import { fitMarkers, resizeMap } from './resizeMap.ts';
import { formatClock } from '../../shared/preferences/index.ts';

type Canvas = { L: typeof Leaflet; map: Leaflet.Map };
type SelfFix = Point & { accuracy?: number };

export function MapCanvas({
  markers,
  select,
  currentUserId,
}: {
  markers: Marker[];
  select: (p: Point) => void;
  currentUserId?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [canvas, setCanvas] = useState<Canvas>();
  const [failed, setFailed] = useState(false);
  const [selfFix, setSelfFix] = useState<SelfFix>();
  const [geoHint, setGeoHint] = useState('');
  const layers = useRef(new Map<string, Leaflet.CircleMarker>());
  const selfDot = useRef<Leaflet.CircleMarker | undefined>(undefined);
  const selfRing = useRef<Leaflet.Circle | undefined>(undefined);
  const previous = useRef(new Map<string, Marker>());
  const fitted = useRef(false);
  const centeredOnSelf = useRef(false);
  const exploring = useRef(false);

  const hasOwnLive = Boolean(currentUserId && markers.some(m => m.type === 'LIVE' && m.userId === currentUserId));

  function locateMe(focusNow: boolean) {
    if (typeof window === 'undefined' || !window.isSecureContext) {
      if (focusNow) setGeoHint('Use HTTPS or localhost to see your current location.');
      return;
    }
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked by browser */ }
    if (!geo) {
      if (focusNow) setGeoHint('Geolocation is unavailable in this browser.');
      return;
    }
    setGeoHint('');
    const handleSuccess = ({ coords }: GeolocationPosition) => {
      const next: SelfFix = {
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: Number.isFinite(coords.accuracy) && coords.accuracy > 0 ? coords.accuracy : undefined,
      };
      setSelfFix(next);
      if (canvas && (focusNow || !exploring.current)) {
        centeredOnSelf.current = true;
        if (focusNow) exploring.current = true;
        canvas.map.setView([next.lat, next.lng], Math.max(canvas.map.getZoom(), 15), { animate: focusNow });
      }
    };
    const handleError = (err: GeolocationPositionError, retried: boolean) => {
      if (err.code === 1) {
        setGeoHint('Allow location access in your browser to see your position on the map.');
        return;
      }
      if (!retried) {
        geo.getCurrentPosition(handleSuccess, e => handleError(e, true), {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
        return;
      }
      setGeoHint(err.code === 3
        ? 'Could not determine your location yet. Try My location again.'
        : 'Your current position is temporarily unavailable.');
    };
    geo.getCurrentPosition(handleSuccess, e => handleError(e, false), {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 15000,
    });
  }

  useEffect(() => {
    const node = host.current!;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    let resize: ResizeObserver | undefined;
    let frame = 0;
    void import('leaflet').then(L => {
      if (disposed) return;
      map = L.map(node, { worldCopyJump: true, trackResize: false }).setView([0, 0], 2);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).on('tileerror', () => setFailed(true)).addTo(map);
      // Preserve a manually chosen view when rotating the device.
      L.DomEvent.on(node, 'pointerdown wheel keydown', markExploring);
      function markExploring() { exploring.current = true; }
      map.once('unload', () => { L.DomEvent.off(node, 'pointerdown wheel keydown', markExploring); });
      map.on('click', event => {
        const p = event.latlng.wrap();
        select({ lat: p.lat, lng: p.lng });
      });
      // Resize the existing instance only. A rotation must not restart location or socket effects.
      resize = new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          if (disposed || !map || !node.clientWidth || !node.clientHeight) return;
          resizeMap(map, layers.current, exploring.current);
        });
      });
      resize.observe(node);
      setCanvas({ L, map });
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      resize?.disconnect();
      cancelAnimationFrame(frame);
      selfDot.current = undefined;
      selfRing.current = undefined;
      map?.remove();
    };
  }, [select]);

  // Locate the signed-in user as soon as the map loads so they see their own area immediately.
  useEffect(() => {
    if (!canvas) return;
    if (typeof window === 'undefined' || !window.isSecureContext) return;
    let geo: Geolocation | undefined;
    try { geo = navigator.geolocation; } catch { /* blocked by browser */ }
    if (!geo) return;
    let cancelled = false;
    const apply = ({ coords }: GeolocationPosition) => {
      if (cancelled) return;
      const next: SelfFix = {
        lat: coords.latitude,
        lng: coords.longitude,
        accuracy: Number.isFinite(coords.accuracy) && coords.accuracy > 0 ? coords.accuracy : undefined,
      };
      setSelfFix(next);
      setGeoHint('');
      if (!exploring.current && !fitted.current) {
        centeredOnSelf.current = true;
        canvas.map.setView([next.lat, next.lng], 15, { animate: false });
      }
    };
    const onError = (err: GeolocationPositionError, retried: boolean) => {
      if (cancelled) return;
      if (err.code === 1) {
        setGeoHint('Allow location access in your browser to see your position on the map.');
        return;
      }
      if (!retried) {
        geo.getCurrentPosition(apply, e => onError(e, true), {
          enableHighAccuracy: false,
          timeout: 10000,
          maximumAge: 60000,
        });
        return;
      }
      setGeoHint('Could not load your current location yet. Click My location to retry.');
    };
    geo.getCurrentPosition(apply, e => onError(e, false), {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 15000,
    });
    return () => { cancelled = true; };
  }, [canvas]);

  // Render a distinct blue "you are here" dot until an active LIVE marker replaces it.
  useEffect(() => {
    if (!canvas) return;
    const { L, map } = canvas;
    if (!selfFix || hasOwnLive) {
      selfDot.current?.closePopup().remove();
      selfDot.current = undefined;
      selfRing.current?.remove();
      selfRing.current = undefined;
      return;
    }
    const point: Leaflet.LatLngTuple = [selfFix.lat, selfFix.lng];
    if (selfFix.accuracy && selfFix.accuracy <= 5000) {
      if (!selfRing.current) {
        selfRing.current = L.circle(point, {
          radius: selfFix.accuracy,
          color: '#2563eb',
          weight: 1,
          opacity: 0.35,
          fillColor: '#3b82f6',
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(map);
      } else {
        selfRing.current.setLatLng(point).setRadius(selfFix.accuracy);
      }
    } else if (selfRing.current) {
      selfRing.current.remove();
      selfRing.current = undefined;
    }
    if (!selfDot.current) {
      selfDot.current = L.circleMarker(point, {
        radius: 9,
        color: '#ffffff',
        weight: 3,
        fillColor: '#2563eb',
        fillOpacity: 1,
        bubblingMouseEvents: false,
      }).addTo(map).bindPopup('Your current location');
    } else {
      selfDot.current.setLatLng(point);
    }
  }, [canvas, selfFix, hasOwnLive]);

  useEffect(() => {
    if (!canvas) return;
    const { L, map } = canvas;
    const ids = new Set(markers.map(m => m.shareId));
    for (const [id, layer] of layers.current) {
      if (!ids.has(id)) {
        layer.closePopup().remove();
        layers.current.delete(id);
        previous.current.delete(id);
      }
    }
    for (const m of markers) {
      const point: Leaflet.LatLngTuple = [m.lat, m.lng];
      if (previous.current.get(m.shareId) === m) continue;
      previous.current.set(m.shareId, m);
      let layer = layers.current.get(m.shareId);
      if (!layer) {
        layer = L.circleMarker(point, {
          radius: m.type === 'PIN' ? 11 : 13, color: '#fff', weight: 3, fillOpacity: 1,
          fillColor: m.type === 'PIN' ? '#ae4b14' : '#08695f', bubblingMouseEvents: false,
        }).addTo(map);
        layers.current.set(m.shareId, layer);
      }
      layer.setLatLng(point);
      const popup = document.createElement('div');
      popup.textContent = m.name + ' · ' + (m.type === 'PIN' ? m.label || 'Pin'
        : 'Live until ' + formatClock(new Date(m.expiresAt!)));
      if (layer.getPopup()) layer.setPopupContent(popup);
      else layer.bindPopup(popup, {
        maxWidth: 128, maxHeight: 104, autoPanPaddingTopLeft: [60, 8],
        autoPanPaddingBottomRight: [8, 30], autoPan: true,
      });
    }
    if (!fitted.current && !centeredOnSelf.current && markers.length) {
      fitMarkers(map, layers.current);
      fitted.current = true;
    }
  }, [canvas, markers]);

  return <>
    <div className="cu-map-canvas" ref={host} role="region" aria-label="Interactive group map" />
    {canvas && (
      <div className="cu-map-actions">
        <Button variant="secondary" size="sm" onClick={() => locateMe(true)}>My location</Button>
        {markers.length > 0 && (
          <Button variant="secondary" size="sm" onClick={() => {
            exploring.current = false;
            canvas.map.closePopup();
            fitMarkers(canvas.map, layers.current);
          }}>Show all markers</Button>
        )}
      </div>
    )}
    {geoHint && <p className="cu-map-status" role="status">{geoHint}</p>}
    {failed && <p role="alert">Map tiles unavailable. Group locations are listed below.</p>}
  </>;
}
